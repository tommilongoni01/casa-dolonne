-- Aggiornamento 25 – Fotovoltaico mese per mese: produzione, autoconsumo, immissione e prelievo dalla rete,
-- consumo della casa e batteria (dai report annuali di FusionSolar). La produzione dei mesi nuovi la aggiunge
-- da sola la lettura automatica (Kiosk); gli altri valori arrivano importando un nuovo report.
-- Da eseguire una volta, dopo l'aggiornamento 24: SQL Editor → New query → incolla tutto → Run. Si può rieseguire.

create table if not exists fotovoltaico_mesi (
    mese date primary key,            -- primo giorno del mese
    produzione numeric,               -- resa FV (kWh)
    autoconsumo numeric,              -- prodotta e usata in casa (kWh)
    immessa numeric,                  -- esportata verso la rete (kWh)
    prelevata numeric,                -- importata dalla rete (kWh)
    consumo numeric,                  -- consumo totale della casa (kWh)
    carica numeric,                   -- energia caricata nella batteria (kWh)
    scarica numeric,                  -- energia scaricata dalla batteria (kWh)
    picco_kw numeric,                 -- potenza di picco del mese (kW)
    dati_fino_al date,                -- ultimo giorno coperto dal report (mese in corso: parziale)
    aggiornato timestamptz not null default now()
);

alter table fotovoltaico_mesi enable row level security;
drop policy if exists "lettura familiari" on fotovoltaico_mesi;
create policy "lettura familiari" on fotovoltaico_mesi for select using (is_membro());
do $$ begin alter publication supabase_realtime add table fotovoltaico_mesi; exception when duplicate_object then null; end $$;

-- Lettura automatica (come nell'aggiornamento 24) + produzione del mese in corso in fotovoltaico_mesi.
create or replace function fotovoltaico_aggiorna() returns void
language plpgsql security definer set search_path = public, extensions
as $$
declare
    st fotovoltaico_stato;
    r record;
    corpo jsonb;
    dati jsonb;
    testo text;
    indirizzo text;
    kwh_mese numeric;   -- (nome diverso dalla colonna mese_kwh, per non confonderli)
begin
    insert into fotovoltaico_stato (id) values (1) on conflict (id) do nothing;
    select * into st from fotovoltaico_stato where id = 1;

    -- 1. Risposta della richiesta precedente
    if st.richiesta is not null then
        select status_code, content, error_msg, created into r from net._http_response where id = st.richiesta;
        if found then
            begin
                corpo := r.content::jsonb;
                if r.status_code = 200 and coalesce((corpo ->> 'success')::boolean, false) then
                    -- Il campo "data" è a sua volta JSON, con le virgolette scritte come &quot;
                    testo := replace(replace(replace(replace(replace(corpo ->> 'data',
                             '&quot;', '"'), '&#39;', ''''), '&lt;', '<'), '&gt;', '>'), '&amp;', '&');
                    dati := testo::jsonb;
                    kwh_mese := nullif(dati -> 'realKpi' ->> 'monthEnergy', '')::numeric;
                    update fotovoltaico_stato set
                        potenza_kw = nullif(dati -> 'realKpi' ->> 'realTimePower', '')::numeric,
                        oggi_kwh   = nullif(dati -> 'realKpi' ->> 'dailyEnergy', '')::numeric,
                        mese_kwh   = kwh_mese,
                        anno_kwh   = nullif(dati -> 'realKpi' ->> 'yearEnergy', '')::numeric,
                        totale_kwh = nullif(dati -> 'realKpi' ->> 'cumulativeEnergy', '')::numeric,
                        aggiornato = r.created,
                        errore = ''
                    where id = 1;
                    -- Il giorno è quello (ora italiana) in cui è arrivata la risposta.
                    insert into fotovoltaico_giorni (giorno, kwh, curva, aggiornato)
                    values (
                        (r.created at time zone 'Europe/Rome')::date,
                        coalesce(nullif(dati -> 'realKpi' ->> 'dailyEnergy', '')::numeric, 0),
                        (select coalesce(jsonb_agg(case when v ~ '^-?[0-9]+(\.[0-9]+)?$' then to_jsonb(v::numeric) else 'null'::jsonb end order by n), '[]'::jsonb)
                           from jsonb_array_elements_text(coalesce(dati -> 'powerCurve' -> 'activePower', '[]'::jsonb)) with ordinality as a(v, n)),
                        r.created
                    )
                    on conflict (giorno) do update set kwh = excluded.kwh, curva = excluded.curva, aggiornato = excluded.aggiornato;
                    -- Produzione del mese in corso (non tocca consumi e batteria, che arrivano dai report).
                    if kwh_mese is not null then
                        insert into fotovoltaico_mesi (mese, produzione, aggiornato)
                        values (date_trunc('month', r.created at time zone 'Europe/Rome')::date, kwh_mese, r.created)
                        on conflict (mese) do update set produzione = greatest(coalesce(fotovoltaico_mesi.produzione, 0), excluded.produzione),
                                                          aggiornato = excluded.aggiornato;
                    end if;
                else
                    update fotovoltaico_stato set errore = 'FusionSolar non ha dato i dati (link Kiosk scaduto o disattivato?)' where id = 1;
                end if;
            exception when others then
                update fotovoltaico_stato set errore = 'Risposta non leggibile: ' || coalesce(r.error_msg, sqlerrm) where id = 1;
            end;
        end if;
    end if;

    -- Le curve più vecchie di 400 giorni non servono più (resta la resa del giorno).
    update fotovoltaico_giorni set curva = '[]'::jsonb where giorno < current_date - 400 and curva <> '[]'::jsonb;

    -- 2. Nuova richiesta, con il link custodito nella cassaforte
    select decrypted_secret into indirizzo from vault.decrypted_secrets where name = 'fusionsolar_kiosk' limit 1;
    if indirizzo is null then
        update fotovoltaico_stato set errore = 'Manca il link Kiosk nella cassaforte (Vault)' where id = 1;
        return;
    end if;
    update fotovoltaico_stato set richiesta = net.http_get(indirizzo, timeout_milliseconds := 20000) where id = 1;
end;
$$;
revoke execute on function fotovoltaico_aggiorna() from public, anon, authenticated;
