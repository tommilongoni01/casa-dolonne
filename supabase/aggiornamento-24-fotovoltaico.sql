-- Aggiornamento 24 – Fotovoltaico: produzione letta in automatico dal link Kiosk di FusionSolar (sola lettura).
-- Ogni 15 minuti Supabase legge potenza, resa (oggi/mese/anno/totale) e curva della giornata e le salva.
-- Il link Kiosk NON sta qui: va messo nella cassaforte (Vault) con la query a parte indicata nella guida.
-- Da eseguire una volta: SQL Editor → New query → incolla tutto → Run. Si può rieseguire.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- Un giorno per riga: resa in kWh e curva di potenza (288 valori in kW, uno ogni 5 minuti; null = nessun dato).
create table if not exists fotovoltaico_giorni (
    giorno date primary key,
    kwh numeric not null default 0,
    curva jsonb not null default '[]',
    aggiornato timestamptz not null default now()
);

-- Ultima lettura (una sola riga): valori del momento, eventuale errore e scadenza del link Kiosk (vale un anno).
create table if not exists fotovoltaico_stato (
    id int primary key default 1 check (id = 1),
    potenza_kw numeric,
    oggi_kwh numeric,
    mese_kwh numeric,
    anno_kwh numeric,
    totale_kwh numeric,
    aggiornato timestamptz,
    errore text not null default '',
    scadenza_kiosk date,
    richiesta bigint
);
insert into fotovoltaico_stato (id, scadenza_kiosk) values (1, date '2027-12-08') on conflict (id) do nothing;

-- I familiari leggono; nessuno scrive dall'app (scrive solo la funzione qui sotto).
alter table fotovoltaico_giorni enable row level security;
alter table fotovoltaico_stato enable row level security;
drop policy if exists "lettura familiari" on fotovoltaico_giorni;
drop policy if exists "lettura familiari" on fotovoltaico_stato;
create policy "lettura familiari" on fotovoltaico_giorni for select using (is_membro());
create policy "lettura familiari" on fotovoltaico_stato for select using (is_membro());
do $$ begin alter publication supabase_realtime add table fotovoltaico_giorni; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table fotovoltaico_stato; exception when duplicate_object then null; end $$;

-- Lettura: prima elabora la risposta della richiesta precedente, poi ne invia una nuova (pg_net è asincrono).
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
                    update fotovoltaico_stato set
                        potenza_kw = nullif(dati -> 'realKpi' ->> 'realTimePower', '')::numeric,
                        oggi_kwh   = nullif(dati -> 'realKpi' ->> 'dailyEnergy', '')::numeric,
                        mese_kwh   = nullif(dati -> 'realKpi' ->> 'monthEnergy', '')::numeric,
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

-- Solo il servizio automatico la esegue, non l'app.
revoke execute on function fotovoltaico_aggiorna() from public, anon, authenticated;

-- Ogni 15 minuti
select cron.schedule('fotovoltaico', '*/15 * * * *', 'select public.fotovoltaico_aggiorna()');
