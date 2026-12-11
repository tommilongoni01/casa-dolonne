-- Aggiornamento 32 – Caldaia ETA: letture dei valori dal pannello ETAtouch (sola lettura).
-- La caldaia risponde solo nella rete dello chalet: un dispositivo collegato lì (Mac, iPhone con Comandi Rapidi,
-- in futuro un Raspberry Pi) la legge e invia le risposte a caldaia_ricevi(), che le interpreta e le salva.
-- Il dispositivo si fa riconoscere con una chiave segreta che serve SOLO a questo (custodita nel Vault).
-- Da eseguire una volta: SQL Editor → New query → incolla tutto → Run. Si può rieseguire.
-- Poi esegui anche aggiornamento-32b-caldaia-variabili-privato.sql (l'elenco dei valori, che resta fuori da GitHub).

-- Valori da leggere: chiave usata dall'app, indirizzo sul pannello, nome e gruppo.
create table if not exists caldaia_variabili (
    chiave text primary key,
    uri text not null,
    nome text not null default '',
    gruppo text not null default '',
    ordine int not null default 0
);

-- Ultima lettura (una sola riga): valori numerici, testi come sul pannello, unità ed errori attivi.
create table if not exists caldaia_stato (
    id int primary key default 1 check (id = 1),
    momento timestamptz,
    valori jsonb not null default '{}',
    testi jsonb not null default '{}',
    unita jsonb not null default '{}',
    -- [{ "blocco": "Caldaia", "messaggio": "…", "priorita": "Avviso", "quando": "2026-10-24 05:21:52", "testo": "…" }]
    errori jsonb not null default '[]',
    fonte text not null default ''
);
insert into caldaia_stato (id) values (1) on conflict (id) do nothing;

-- Storico: una riga per lettura (solo i valori numerici e i testi).
create table if not exists caldaia_letture (
    id bigint generated always as identity primary key,
    momento timestamptz not null default now(),
    valori jsonb not null default '{}',
    testi jsonb not null default '{}'
);
create index if not exists caldaia_letture_momento on caldaia_letture (momento);

-- I familiari leggono; nessuno scrive dall'app (scrive solo caldaia_ricevi).
do $$
declare tabella text;
begin
    foreach tabella in array array['caldaia_variabili', 'caldaia_stato', 'caldaia_letture'] loop
        execute format('alter table %I enable row level security', tabella);
        execute format('drop policy if exists "lettura familiari" on %I', tabella);
        execute format('create policy "lettura familiari" on %I for select using (is_membro())', tabella);
    end loop;
    begin alter publication supabase_realtime add table caldaia_stato; exception when duplicate_object then null; end;
end $$;

-- Chiave segreta del raccoglitore (la crea una sola volta; per cambiarla: delete from vault.secrets where name = 'caldaia_chiave').
do $$ begin
    if not exists (select 1 from vault.secrets where name = 'caldaia_chiave') then
        perform vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'caldaia_chiave', 'Chiave del raccoglitore della caldaia ETA');
    end if;
end $$;

create or replace function caldaia_chiave_valida(chiave text) returns boolean
language sql stable security definer set search_path = public as $$
    select coalesce(chiave, '') <> '' and chiave = (select decrypted_secret from vault.decrypted_secrets where name = 'caldaia_chiave' limit 1)
$$;
revoke execute on function caldaia_chiave_valida(text) from public, anon, authenticated;

-- Elenco dei valori da leggere, per il raccoglitore: [{ "k": "caldaia_temp", "uri": "/40/10511/0/0/12161" }].
create or replace function caldaia_elenco(chiave text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    if not caldaia_chiave_valida(chiave) then raise exception 'Chiave non valida'; end if;
    return (select coalesce(jsonb_agg(jsonb_build_object('k', v.chiave, 'uri', v.uri) order by v.ordine), '[]') from caldaia_variabili v);
end $$;

-- Riceve le risposte del pannello così come arrivano (XML) e le salva.
-- letture: [{ "k": "caldaia_temp", "x": "<?xml …><eta …><value … unit=\"°C\" scaleFactor=\"10\" …>700</value></eta>" }]
-- errori: la risposta di /user/errors (XML), facoltativa.
create or replace function caldaia_ricevi(chiave text, letture jsonb, errori text default null, fonte text default '') returns text
language plpgsql security definer set search_path = public as $$
declare
    v record;
    doc xml;
    grezzo text;
    scala numeric;
    valori jsonb := '{}';
    testi jsonb := '{}';
    unita jsonb := '{}';
    elenco_errori jsonb := '[]';
    ultima timestamptz;
    kg numeric;
    pellet uuid;
begin
    if not caldaia_chiave_valida(chiave) then raise exception 'Chiave non valida'; end if;
    -- Due dispositivi allo chalet nello stesso momento: basta una lettura ogni 4 minuti.
    select momento into ultima from caldaia_stato where id = 1;
    if ultima is not null and ultima > now() - interval '4 minutes' then return 'recente'; end if;

    for v in select e ->> 'k' as k, e ->> 'x' as x from jsonb_array_elements(coalesce(letture, '[]')) e loop
        continue when v.k is null or v.x is null or not exists (select 1 from caldaia_variabili where caldaia_variabili.chiave = v.k);
        begin
            doc := xmlparse(document regexp_replace(v.x, '^\s*<\?xml[^>]*\?>', ''));
            -- local-name(): niente spazi dei nomi, il risultato non dipende da come il pannello li scrive.
            grezzo := (xpath('//*[local-name()="value"]/text()', doc))[1]::text;
            scala := nullif((xpath('//*[local-name()="value"]/@scaleFactor', doc))[1]::text, '')::numeric;
            testi := testi || jsonb_build_object(v.k, (xpath('//*[local-name()="value"]/@strValue', doc))[1]::text);
            unita := unita || jsonb_build_object(v.k, coalesce((xpath('//*[local-name()="value"]/@unit', doc))[1]::text, ''));
            if grezzo ~ '^-?[0-9.]+(e[+-]?[0-9]+)?$' then
                valori := valori || jsonb_build_object(v.k, round(grezzo::numeric / coalesce(nullif(scala, 0), 1), 3));
            end if;
        exception when others then null;   -- una risposta non leggibile non blocca le altre
        end;
    end loop;
    if valori = '{}' and testi = '{}' then raise exception 'Nessun valore leggibile'; end if;

    -- Errori attivi, blocco per blocco.
    if coalesce(errori, '') <> '' then
        begin
            doc := xmlparse(document regexp_replace(errori, '^\s*<\?xml[^>]*\?>', ''));
            select coalesce(jsonb_agg(jsonb_build_object(
                       'blocco', (xpath('/*/@name', fub))[1]::text,
                       'messaggio', trim((xpath('/*/@msg', er))[1]::text),
                       'priorita', (xpath('/*/@priority', er))[1]::text,
                       'quando', (xpath('/*/@time', er))[1]::text,
                       'testo', trim((xpath('/*/text()', er))[1]::text))), '[]')
              into elenco_errori
              from unnest(xpath('//*[local-name()="fub"]', doc)) fub,
                   unnest(xpath('/*/*[local-name()="error"]', fub)) er;
        exception when others then elenco_errori := '[]';
        end;
    end if;

    update caldaia_stato set momento = now(), valori = caldaia_ricevi.valori, testi = caldaia_ricevi.testi,
                             unita = caldaia_ricevi.unita, errori = elenco_errori, fonte = left(coalesce(caldaia_ricevi.fonte, ''), 40)
    where id = 1;
    insert into caldaia_letture (valori, testi) values (caldaia_ricevi.valori, caldaia_ricevi.testi);

    -- Deposito del pellet: una lettura automatica ogni 3 ore, con lo stato attuale delle stanze.
    kg := (caldaia_ricevi.valori ->> 'deposito_scorta')::numeric;
    select id into pellet from prodotti where categoria = 'pellet' order by ordine limit 1;
    if kg is not null and pellet is not null and not exists (
        select 1 from letture_deposito where prodotto_id = pellet and momento > now() - interval '3 hours') then
        insert into letture_deposito (prodotto_id, momento, kg, stanze, note)
        values (pellet, now(), round(kg), coalesce((select stanze from riscaldamento order by momento desc limit 1), '{}'), 'Lettura automatica dalla caldaia');
    end if;
    return 'ok ' || (select count(*) from jsonb_object_keys(caldaia_ricevi.valori)) || ' valori, ' || jsonb_array_length(elenco_errori) || ' errori';
end $$;

-- Le due funzioni del raccoglitore si possono chiamare con la chiave pubblica dell'app, ma funzionano solo con la chiave segreta.
grant execute on function caldaia_elenco(text) to anon, authenticated;
grant execute on function caldaia_ricevi(text, jsonb, text, text) to anon, authenticated;

-- Chiave da copiare nel raccoglitore (Mac, Comandi Rapidi…): non scriverla in nessun file pubblicato.
select decrypted_secret as chiave_raccoglitore from vault.decrypted_secrets where name = 'caldaia_chiave';
