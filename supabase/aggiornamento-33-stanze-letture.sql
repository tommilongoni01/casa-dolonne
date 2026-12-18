-- =====================================================================
-- Aggiornamento 33: le letture automatiche del deposito pellet salvano
-- le stanze accese in quel momento, lette dal pannello della caldaia
-- (prima prendevano l'ultimo stato segnato a mano, ormai fermo).
-- Si può rieseguire senza problemi.
-- =====================================================================

-- Stanze accese secondo il pannello: { "sala": "on", "studio": "off", …, "piscina": "on" }.
-- Dai testi "stanza_<nome>_stato" (On / Riscaldare = accesa) e dallo stato del riscaldamento della piscina.
create or replace function caldaia_stanze(testi jsonb) returns jsonb
language sql immutable set search_path = public as $$
    select coalesce(jsonb_object_agg(nome, stato), '{}') from (
        select substring(key from '^stanza_(.*)_stato$') as nome,
               case when trim(value) ~* '^(on\y|riscald)' then 'on' else 'off' end as stato
          from jsonb_each_text(coalesce(testi, '{}')) where key ~ '^stanza_.*_stato$'
        union all
        select 'piscina', case when trim(testi ->> 'piscina_stato') ~* '^(carica$|riscald)' then 'on' else 'off' end
         where testi ? 'piscina_stato'
    ) s
$$;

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
    -- (nomi diversi dalle colonne valori, testi, unita: niente ambiguità)
    val jsonb := '{}';
    txt jsonb := '{}';
    uni jsonb := '{}';
    elenco_errori jsonb := '[]';
    ultima timestamptz;
    kg numeric;
    pellet uuid;
    origine text := left(coalesce(fonte, ''), 40);   -- nome del dispositivo che invia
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
            txt := txt || jsonb_build_object(v.k, (xpath('//*[local-name()="value"]/@strValue', doc))[1]::text);
            uni := uni || jsonb_build_object(v.k, coalesce((xpath('//*[local-name()="value"]/@unit', doc))[1]::text, ''));
            if grezzo ~ '^-?[0-9.]+(e[+-]?[0-9]+)?$' then
                val := val || jsonb_build_object(v.k, round(grezzo::numeric / coalesce(nullif(scala, 0), 1), 3));
            end if;
        exception when others then null;   -- una risposta non leggibile non blocca le altre
        end;
    end loop;
    if val = '{}' and txt = '{}' then raise exception 'Nessun valore leggibile'; end if;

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

    update caldaia_stato set momento = now(), valori = val, testi = txt,
                             unita = uni, errori = elenco_errori, fonte = origine
    where id = 1;
    insert into caldaia_letture (valori, testi) values (val, txt);

    -- Deposito del pellet: una lettura automatica ogni 3 ore, con le stanze accese in quel momento (dal pannello).
    kg := (val ->> 'deposito_scorta')::numeric;
    select id into pellet from prodotti where categoria = 'pellet' order by ordine limit 1;
    if kg is not null and pellet is not null and not exists (
        select 1 from letture_deposito where prodotto_id = pellet and momento > now() - interval '3 hours') then
        insert into letture_deposito (prodotto_id, momento, kg, stanze, note)
        values (pellet, now(), round(kg), caldaia_stanze(txt), 'Lettura automatica dalla caldaia');
    end if;
    return 'ok ' || (select count(*) from jsonb_object_keys(val)) || ' valori, ' || jsonb_array_length(elenco_errori) || ' errori';
end $$;

-- Letture automatiche già salvate: stanze dalla lettura del pannello più vicina (entro 15 minuti).
update letture_deposito l
   set stanze = caldaia_stanze((
        select c.testi from caldaia_letture c
         where c.momento between l.momento - interval '15 minutes' and l.momento + interval '15 minutes'
         order by abs(extract(epoch from c.momento - l.momento)) limit 1))
 where l.note = 'Lettura automatica dalla caldaia'
   and exists (select 1 from caldaia_letture c
                where c.momento between l.momento - interval '15 minutes' and l.momento + interval '15 minutes');

select count(*) as letture_con_stanze from letture_deposito
 where note = 'Lettura automatica dalla caldaia' and stanze <> '{}';
