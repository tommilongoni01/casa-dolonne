-- Aggiornamento 50 – Pompa di calore: consumi giornalieri dalla pagina CONSUMO del pannello (sola lettura).
-- Una volta al giorno chi legge il pannello apre la pagina CONSUMO, legge i kWh di luce (elettrici) e di calore (termici)
-- di oggi e di ieri e li invia insieme ai valori della PANORAMICA. Da qui l'app calcola costi e confronti con il pellet.
-- Richiede l'aggiornamento 48. Da eseguire una volta: SQL Editor → New query → incolla tutto → Run. Si può rieseguire.

-- Un giorno per riga: totali e, se il pannello li divide, le voci (riscaldamento, acqua calda, raffrescamento).
create table if not exists pdc_giorni (
    giorno date primary key,
    kwh_el numeric,
    kwh_th numeric,
    -- { "riscaldamento": { "el": 12.3, "th": 41.0 }, "acs": { … }, "raffrescamento": { … } }
    voci jsonb not null default '{}',
    aggiornato timestamptz not null default now()
);
alter table pdc_giorni enable row level security;
drop policy if exists "lettura familiari" on pdc_giorni;
create policy "lettura familiari" on pdc_giorni for select using (is_membro());
do $$ begin
    alter publication supabase_realtime add table pdc_giorni;
exception when duplicate_object then null;
end $$;

-- pdc_ricevi con i consumi (facoltativi):
-- consumi: [{ "giorno": "2026-12-23", "kwh_el": 18.4, "kwh_th": 61.2, "voci": { "riscaldamento": { "el": 15.1, "th": 52.0 }, … } }]
drop function if exists pdc_ricevi(text, jsonb, text);
create or replace function pdc_ricevi(chiave text, valori jsonb, fonte text default '', consumi jsonb default null) returns text
language plpgsql security definer set search_path = public as $$
declare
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
    c jsonb;
    val jsonb := '{}';
    voce text;
    voci_ok jsonb;
    giorno_c date;
    el numeric;
    th numeric;
    giorni int := 0;
    ultima timestamptz;
    origine text := left(coalesce(fonte, ''), 40);   -- (nome diverso dalla colonna: niente ambiguità)
    -- kWh plausibili in un giorno (null = valore assente o fuori scala)
    plausibile constant numeric := 500;
begin
    if not caldaia_chiave_valida(chiave) then raise exception 'Chiave non valida'; end if;

    -- Consumi giornalieri: si salvano sempre (il valore di oggi si aggiorna, quello di ieri diventa definitivo).
    for c in select * from jsonb_array_elements(coalesce(consumi, '[]')) loop
        begin
            giorno_c := (c ->> 'giorno')::date;
        exception when others then continue;
        end;
        continue when giorno_c is null or giorno_c > current_date + 1 or giorno_c < current_date - 7;
        el := case when jsonb_typeof(c -> 'kwh_el') = 'number' and (c ->> 'kwh_el')::numeric between 0 and plausibile then (c ->> 'kwh_el')::numeric end;
        th := case when jsonb_typeof(c -> 'kwh_th') = 'number' and (c ->> 'kwh_th')::numeric between 0 and plausibile then (c ->> 'kwh_th')::numeric end;
        voci_ok := '{}';
        for voce in select * from jsonb_object_keys(case when jsonb_typeof(c -> 'voci') = 'object' then c -> 'voci' else '{}' end) loop
            continue when voce not in ('riscaldamento', 'acs', 'raffrescamento');
            voci_ok := voci_ok || jsonb_build_object(voce, jsonb_strip_nulls(jsonb_build_object(
                'el', case when jsonb_typeof(c -> 'voci' -> voce -> 'el') = 'number' and (c -> 'voci' -> voce ->> 'el')::numeric between 0 and plausibile then c -> 'voci' -> voce -> 'el' end,
                'th', case when jsonb_typeof(c -> 'voci' -> voce -> 'th') = 'number' and (c -> 'voci' -> voce ->> 'th')::numeric between 0 and plausibile then c -> 'voci' -> voce -> 'th' end)));
        end loop;
        continue when el is null and th is null and voci_ok = '{}';
        insert into pdc_giorni (giorno, kwh_el, kwh_th, voci, aggiornato) values (giorno_c, el, th, voci_ok, now())
        on conflict (giorno) do update set kwh_el = excluded.kwh_el, kwh_th = excluded.kwh_th, voci = excluded.voci, aggiornato = now();
        giorni := giorni + 1;
    end loop;

    -- Valori della PANORAMICA: al massimo una lettura ogni 5 minuti.
    select momento into ultima from pdc_stato where id = 1;
    if ultima is not null and ultima > now() - interval '5 minutes' then
        return 'recente' || case when giorni > 0 then ' (consumi di ' || giorni || ' giorni salvati)' else '' end;
    end if;
    for k, v in select * from jsonb_each(coalesce(valori, '{}')) loop
        continue when not limiti ? k or jsonb_typeof(v) <> 'number';
        continue when v::numeric < (limiti -> k ->> 0)::numeric or v::numeric > (limiti -> k ->> 1)::numeric;
        val := val || jsonb_build_object(k, v);
    end loop;
    if (select count(*) from jsonb_object_keys(val)) < 10 then
        if giorni > 0 then return 'consumi di ' || giorni || ' giorni salvati'; end if;
        raise exception 'Troppi pochi valori leggibili';
    end if;

    update pdc_stato set momento = now(), valori = val, fonte = origine where id = 1;
    insert into pdc_letture (valori) values (val);
    return 'salvato (' || (select count(*) from jsonb_object_keys(val)) || ' valori'
           || case when giorni > 0 then ', consumi di ' || giorni || ' giorni' else '' end || ')';
end $$;
revoke execute on function pdc_ricevi(text, jsonb, text, jsonb) from public;
grant execute on function pdc_ricevi(text, jsonb, text, jsonb) to anon, authenticated;
