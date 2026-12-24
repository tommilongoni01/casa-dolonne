-- Aggiornamento 48 – Pompa di calore: valori della pagina PANORAMICA del pannello Weintek (sola lettura).
-- Chi legge lo schermo del pannello (per ora lo script sul Mac, raccoglitore/pdc-schermo.command; più avanti un
-- apparecchio allo chalet) invia i numeri a pdc_ricevi(), con la stessa chiave segreta del raccoglitore della caldaia.
-- Da eseguire una volta: SQL Editor → New query → incolla tutto → Run. Si può rieseguire.

-- Ultima lettura (una sola riga).
create table if not exists pdc_stato (
    id int primary key default 1 check (id = 1),
    momento timestamptz,
    valori jsonb not null default '{}',
    fonte text not null default ''
);
insert into pdc_stato (id) values (1) on conflict (id) do nothing;

-- Storico: una riga per lettura (una all'ora: circa 9.000 righe l'anno, pochi MB).
create table if not exists pdc_letture (
    id bigint generated always as identity primary key,
    momento timestamptz not null default now(),
    valori jsonb not null default '{}'
);
create index if not exists pdc_letture_momento on pdc_letture (momento);

-- I familiari leggono; nessuno scrive dall'app (scrive solo pdc_ricevi).
do $$
declare tabella text;
begin
    foreach tabella in array array['pdc_stato', 'pdc_letture'] loop
        execute format('alter table %I enable row level security', tabella);
        execute format('drop policy if exists "lettura familiari" on %I', tabella);
        execute format('create policy "lettura familiari" on %I for select using (is_membro())', tabella);
    end loop;
    begin alter publication supabase_realtime add table pdc_stato; exception when duplicate_object then null; end;
end $$;

-- Riceve i valori letti: { "mandata": 34.6, "ritorno": 34.3, "esterna": 11.9, "kw_in": 0.01, "cop": null, … }.
-- Si tengono solo le chiavi conosciute e solo numeri in un intervallo plausibile (una cifra letta male non entra).
create or replace function pdc_ricevi(chiave text, valori jsonb, fonte text default '') returns text
language plpgsql security definer set search_path = public as $$
declare
    -- chiave → [minimo, massimo]
    limiti jsonb := '{
        "mandata": [-30, 90], "ritorno": [-30, 90], "impianto": [-30, 90], "acs": [-30, 90], "b10": [-30, 90],
        "testa_comp": [-40, 150], "esterna": [-40, 50], "scarico": [-40, 150],
        "bassa_press": [0, 60], "alta_press": [0, 60], "evaporazione": [-60, 80], "condensazione": [-60, 90],
        "subcooling": [-40, 40], "delta_avvio": [0, 3600], "ventola_w": [0, 5000], "portata": [0, 500],
        "eev": [0, 100], "sh": [-40, 60], "inj": [0, 100], "tj": [-40, 100],
        "kw_in": [0, 50], "kw_out": [0, 100], "cop": [0, 15], "percentuale": [0, 100], "giri_comp": [0, 200]
    }';
    k text;
    v jsonb;
    val jsonb := '{}';
    ultima timestamptz;
    origine text := left(coalesce(fonte, ''), 40);   -- (nome diverso dalla colonna: niente ambiguità)
begin
    if not caldaia_chiave_valida(chiave) then raise exception 'Chiave non valida'; end if;
    -- Al massimo una lettura ogni 5 minuti.
    select momento into ultima from pdc_stato where id = 1;
    if ultima is not null and ultima > now() - interval '5 minutes' then return 'recente'; end if;

    for k, v in select * from jsonb_each(coalesce(valori, '{}')) loop
        continue when not limiti ? k or jsonb_typeof(v) <> 'number';
        continue when v::numeric < (limiti -> k ->> 0)::numeric or v::numeric > (limiti -> k ->> 1)::numeric;
        val := val || jsonb_build_object(k, v);
    end loop;
    if (select count(*) from jsonb_object_keys(val)) < 10 then raise exception 'Troppi pochi valori leggibili'; end if;

    update pdc_stato set momento = now(), valori = val, fonte = origine where id = 1;
    insert into pdc_letture (valori) values (val);
    return 'salvato (' || (select count(*) from jsonb_object_keys(val)) || ' valori)';
end $$;
revoke execute on function pdc_ricevi(text, jsonb, text) from public;
grant execute on function pdc_ricevi(text, jsonb, text) to anon, authenticated;
