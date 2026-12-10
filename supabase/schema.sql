-- =====================================================================
-- Casa Dolonne – struttura completa del database (Supabase / PostgreSQL)
--
-- Serve per creare il database da zero su un progetto Supabase nuovo (per esempio per ripartire
-- da un backup): SQL Editor → New query → incolla tutto questo file → Run. Si può rieseguire.
--
-- Poi, sempre nel SQL Editor:
--   1. Registra il primo familiare con ruolo editor:
--        insert into membri (email, nome, ruolo) values ('email@esempio.it', 'Nome', 'editor');
--      Gli altri familiari si aggiungono dall'app (Impostazioni → Famiglia).
--   2. Fotovoltaico: metti il link Kiosk di FusionSolar nella cassaforte (non va mai scritto nei file):
--        select vault.create_secret('https://…link Kiosk…', 'fusionsolar_kiosk');
-- =====================================================================

-- ---------------------------------------------------------------------
-- Familiari e ruoli
-- ---------------------------------------------------------------------
create table if not exists membri (
    email text primary key,
    nome text not null default '',
    ruolo text not null default 'lettore' check (ruolo in ('editor', 'lettore')),
    creato timestamptz not null default now()
);

-- Email dell'utente collegato, in minuscolo.
create or replace function email_corrente() returns text
language sql stable as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

-- true se l'utente collegato è un familiare registrato.
create or replace function is_membro() returns boolean
language sql stable security definer set search_path = public as $$
    select exists (select 1 from membri where lower(email) = email_corrente())
$$;

-- true se l'utente collegato può modificare i dati.
create or replace function is_editor() returns boolean
language sql stable security definer set search_path = public as $$
    select exists (select 1 from membri where lower(email) = email_corrente() and ruolo = 'editor')
$$;

-- ---------------------------------------------------------------------
-- Impianti, contatti e contratti
-- ---------------------------------------------------------------------
create table if not exists sezioni (
    id uuid primary key default gen_random_uuid(),
    nome text not null default '',
    icona text not null default 'chiave',
    ordine int not null default 0,
    -- 'generale' = Manutenzioni Generali (lavori della casa divisi per categoria).
    speciale text not null default ''
);

create table if not exists contatti (
    id uuid primary key default gen_random_uuid(),
    nome text not null default '',
    cognome text not null default '',
    azienda text not null default '',
    ruolo text not null default '',
    telefono text not null default '',
    cellulare text not null default '',
    email text not null default '',
    indirizzo text not null default '',
    sito_web text not null default '',
    note text not null default '',
    preferito boolean not null default false,
    sezioni uuid[] not null default '{}'
);

create table if not exists contratti (
    id uuid primary key default gen_random_uuid(),
    titolo text not null default '',
    numero text not null default '',
    fornitore text not null default '',
    sezioni uuid[] not null default '{}',
    inizio date,
    scadenza date,
    durata_valore int,
    durata_unita text not null default 'anni',
    rinnovo_automatico boolean not null default false,
    -- Giorni di preavviso per l'avviso di scadenza (-1 = nessun avviso).
    preavviso_giorni int not null default 30,
    obbligo_legge boolean not null default false,
    interventi_anno int not null default 0,
    -- Voci di costo annue IVA esclusa: [{ "nome": "Canone", "importo": 250, "iva": 22 }].
    voci jsonb not null default '[]',
    -- Cambi di costo negli anni: [{ "anno": 2025, "voce": 0, "importo": 262, "nota": "" }].
    variazioni jsonb not null default '[]',
    adeguamento_percentuale numeric not null default 0,
    note text not null default '',
    allegato text not null default '',
    nome_allegato text not null default ''
);

-- ---------------------------------------------------------------------
-- Magazzino e operazioni
-- ---------------------------------------------------------------------
create table if not exists operazioni (
    id uuid primary key default gen_random_uuid(),
    sezione_id uuid references sezioni(id) on delete cascade,
    titolo text not null default '',
    -- generica, storico, lavori, ph, ossigeno, cambioAcqua, pellet, cenere, bollette
    tipo text not null default 'generica',
    descrizione text not null default '',
    passaggi text[] not null default '{}',
    note text not null default '',
    ordine int not null default 0,
    giorni_allarme int not null default 0,
    -- Simbolo scelto (vuoto = quello del tipo di operazione).
    icona text not null default '',
    -- Bollette: dati della fornitura (POD, fornitore, numero cliente…).
    fornitura jsonb not null default '{}'
);

create table if not exists prodotti (
    id uuid primary key default gen_random_uuid(),
    nome text not null default '',
    codice text not null default '',
    categoria text not null default 'altro',
    -- Simbolo scelto (vuoto = scatola).
    icona text not null default '',
    -- Liquido, Polvere, Granulare…
    stato text not null default '',
    unita text not null default 'pz',
    scorta_minima numeric not null default 0,
    consumo_mensile numeric,
    -- Formati di confezione in unità del prodotto, es. [5, 1] = taniche da 5 l e da 1 l.
    confezioni jsonb not null default '[]',
    -- [{ "nome": "Gecostore", "link": "https://…" }]
    fornitori jsonb not null default '[]',
    note text not null default '',
    ordine int not null default 0,
    -- Operazione (e quindi impianto) a cui è collegato il prodotto.
    operazione_id uuid references operazioni(id) on delete set null
);

create table if not exists movimenti (
    id uuid primary key default gen_random_uuid(),
    prodotto_id uuid references prodotti(id) on delete cascade,
    data date not null default current_date,
    tipo text not null default 'consumo' check (tipo in ('acquisto', 'consumo', 'rettifica')),
    quantita numeric not null default 0,
    costo numeric not null default 0,
    fornitore text not null default '',
    descrizione_prodotto text not null default '',
    -- Confezioni del movimento, es. [{"litri": 5, "numero": 2, "prezzo": 30}].
    confezioni jsonb not null default '[]',
    -- Acquisti: {"prezzo_unitario": 32.5, "iva_percentuale": 22, "precarico": 4} (precarico = giacenza prima del carico).
    dettagli jsonb not null default '{}',
    note text not null default ''
);

-- Guide in PDF degli impianti (categoria manuale o scheda) e schede tecniche dei prodotti (prodotto_id).
create table if not exists documenti (
    id uuid primary key default gen_random_uuid(),
    titolo text not null default '',
    nome_file text not null default '',
    percorso text not null default '',
    dimensione bigint not null default 0,
    aggiunto timestamptz not null default now(),
    categoria text not null default 'manuale',
    versione text not null default '',
    note text not null default '',
    -- Impianti della guida; "generale" = compare solo nel menu Guide, nel gruppo Generale.
    sezioni jsonb not null default '[]',
    generale boolean not null default false,
    prodotto_id uuid references prodotti(id) on delete cascade
);

create table if not exists tipologie (
    id uuid primary key default gen_random_uuid(),
    operazione_id uuid references operazioni(id) on delete cascade,
    nome text not null default '',
    mesi_avviso int not null default 0,
    ordine int not null default 0
);

create table if not exists interventi (
    id uuid primary key default gen_random_uuid(),
    operazione_id uuid references operazioni(id) on delete cascade,
    tipologia_id uuid references tipologie(id) on delete set null,
    contratto_id uuid references contratti(id) on delete set null,
    data date not null default current_date,
    titolo text not null default '',
    -- 'ditta' o 'proprio', con il nome di chi l'ha fatto.
    eseguito_da text not null default 'ditta',
    esecutore text not null default '',
    costo numeric not null default 0,
    -- Foto e fatture: [{ "percorso": "…", "nome": "…" }]
    allegati jsonb not null default '[]',
    note text not null default ''
);

-- ---------------------------------------------------------------------
-- Piscina, caldaia e riscaldamento
-- ---------------------------------------------------------------------
create table if not exists misure_ph (
    id uuid primary key default gen_random_uuid(),
    data date not null default current_date,
    dosimetro numeric,
    scuba numeric,
    note text not null default ''
);

create table if not exists processi_acqua (
    id uuid primary key default gen_random_uuid(),
    tipo text not null default 'svuotamento' check (tipo in ('svuotamento', 'riempimento')),
    inizio timestamptz not null default now(),
    fine timestamptz,
    livello_iniziale numeric not null default 0,
    livello_finale numeric,
    livello_obiettivo numeric,
    temperatura_iniziale numeric,
    temperatura_finale numeric,
    -- [{ "ora": "2026-11-15T10:00:00Z", "livello": -5 }]
    letture jsonb not null default '[]',
    note text not null default ''
);

create table if not exists svuotamenti_cenere (
    id uuid primary key default gen_random_uuid(),
    data date not null default current_date,
    scorta_kg numeric,
    note text not null default ''
);

create table if not exists letture_deposito (
    id uuid primary key default gen_random_uuid(),
    prodotto_id uuid references prodotti(id) on delete cascade,
    momento timestamptz not null default now(),
    kg numeric not null default 0,
    -- Stato delle stanze al momento della lettura: { "sala": "on", "studio": "antigelo", … }
    stanze jsonb not null default '{}',
    note text not null default ''
);

-- Stanze del riscaldamento: stato di tutte le stanze dopo ogni cambio.
create table if not exists riscaldamento (
    id uuid primary key default gen_random_uuid(),
    momento timestamptz not null default now(),
    stanze jsonb not null default '{}',
    autore text not null default '',
    note text not null default ''
);

-- ---------------------------------------------------------------------
-- Energia: bollette e fotovoltaico
-- ---------------------------------------------------------------------
create table if not exists bollette (
    id uuid primary key default gen_random_uuid(),
    operazione_id uuid references operazioni(id) on delete cascade,
    anno int not null,
    bimestre int check (bimestre between 1 and 6),
    -- 'bimestre' = bolletta; 'altro' = altro costo dell'energia (es. allacciamento), con solo data, importo e note.
    tipo text not null default 'bimestre',
    fornitore text not null default '',
    dal date,
    al date,
    importo numeric,
    kwh numeric,
    kwh_mese1 numeric,
    kwh_mese2 numeric,
    potenza_max numeric,
    -- Quota per consumi in €/kWh (senza accise e IVA), per il risparmio del fotovoltaico.
    prezzo_kwh numeric,
    note text not null default ''
);

-- Fotovoltaico: un giorno per riga. Resa e curva di potenza (288 valori in kW, uno ogni 5 minuti) dalla lettura
-- automatica; consumo, rete e batteria dai report di FusionSolar.
create table if not exists fotovoltaico_giorni (
    giorno date primary key,
    kwh numeric not null default 0,
    curva jsonb not null default '[]',
    autoconsumo numeric,
    immessa numeric,
    prelevata numeric,
    consumo numeric,
    carica numeric,
    scarica numeric,
    picco_kw numeric,
    aggiornato timestamptz not null default now()
);

-- Ultima lettura automatica (una sola riga): valori del momento, eventuale errore e scadenza del link Kiosk.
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
insert into fotovoltaico_stato (id) values (1) on conflict (id) do nothing;

-- Mese per mese (dai report annuali; la produzione del mese in corso la aggiunge la lettura automatica).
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

-- ---------------------------------------------------------------------
-- Impostazioni condivise: controlli da fare quando gela, data dell'ultimo backup…
-- ---------------------------------------------------------------------
create table if not exists impostazioni (
    id uuid primary key default gen_random_uuid(),
    chiave text not null unique,
    valore jsonb not null default '{}'
);
insert into impostazioni (chiave, valore)
values ('gelo', '{"voci": ["Verifica grondaie", "Verifica pannelli solari"], "spunte": {}}')
on conflict (chiave) do nothing;

-- ---------------------------------------------------------------------
-- Regole di accesso: i familiari leggono, gli editor modificano.
-- Le tabelle del fotovoltaico le scrive solo la lettura automatica.
-- ---------------------------------------------------------------------
do $$
declare
    tabella text;
begin
    foreach tabella in array array[
        'membri', 'sezioni', 'contatti', 'documenti', 'contratti', 'prodotti', 'movimenti',
        'operazioni', 'tipologie', 'interventi', 'misure_ph', 'processi_acqua', 'svuotamenti_cenere',
        'letture_deposito', 'bollette', 'impostazioni', 'riscaldamento',
        'fotovoltaico_giorni', 'fotovoltaico_stato', 'fotovoltaico_mesi'
    ] loop
        execute format('alter table %I enable row level security', tabella);
        execute format('drop policy if exists "lettura familiari" on %I', tabella);
        execute format('drop policy if exists "modifica editor" on %I', tabella);
        execute format('create policy "lettura familiari" on %I for select using (is_membro())', tabella);
        if tabella not like 'fotovoltaico%' then
            execute format('create policy "modifica editor" on %I for all using (is_editor()) with check (is_editor())', tabella);
        end if;
        -- Aggiornamenti in tempo reale verso tutti i dispositivi.
        begin
            execute format('alter publication supabase_realtime add table %I', tabella);
        exception when duplicate_object then null;
        end;
    end loop;
end $$;

-- ---------------------------------------------------------------------
-- File (PDF delle guide, foto, allegati): spazio privato "file".
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('file', 'file', false)
on conflict (id) do nothing;

drop policy if exists "file lettura familiari" on storage.objects;
drop policy if exists "file caricamento editor" on storage.objects;
drop policy if exists "file modifica editor" on storage.objects;
drop policy if exists "file eliminazione editor" on storage.objects;

create policy "file lettura familiari" on storage.objects
    for select using (bucket_id = 'file' and is_membro());
create policy "file caricamento editor" on storage.objects
    for insert with check (bucket_id = 'file' and is_editor());
create policy "file modifica editor" on storage.objects
    for update using (bucket_id = 'file' and is_editor());
create policy "file eliminazione editor" on storage.objects
    for delete using (bucket_id = 'file' and is_editor());

-- ---------------------------------------------------------------------
-- Fotovoltaico: lettura automatica del link Kiosk di FusionSolar ogni 15 minuti (sola lettura).
-- Prima elabora la risposta della richiesta precedente, poi ne invia una nuova (pg_net è asincrono).
-- ---------------------------------------------------------------------
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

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

-- Solo il servizio automatico la esegue, non l'app.
revoke execute on function fotovoltaico_aggiorna() from public, anon, authenticated;

-- Ogni 15 minuti (rieseguendo il file, la pianificazione con lo stesso nome viene aggiornata).
select cron.schedule('fotovoltaico', '*/15 * * * *', 'select public.fotovoltaico_aggiorna()');

-- ---------------------------------------------------------------------
-- "Risveglio": usata dal controllo automatico settimanale di GitHub
-- per evitare che il progetto gratuito venga sospeso per inattività.
-- ---------------------------------------------------------------------
create or replace function risveglio() returns text
language sql stable security definer set search_path = public as $$
    select 'ok ' || (select count(*) from sezioni)::text
$$;
grant execute on function risveglio() to anon;
