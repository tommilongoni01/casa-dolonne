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
--   3. Caldaia: la chiave del raccoglitore si crea da sola; per leggerla:
--        select decrypted_secret from vault.decrypted_secrets where name = 'caldaia_chiave';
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
    ordine int not null default 0,
    -- Filtri: manuale di pulizia del filtro (passaggi con foto: [{ "testo": "…", "foto": "percorso" | null }]).
    descrizione text not null default '',
    passaggi jsonb not null default '[]',
    -- Componenti dell'impianto idraulico: "filtro" (da pulire) o "dosatore" (da caricare con un prodotto del magazzino).
    tipo text not null default 'filtro',
    prodotto_id uuid references prodotti(id) on delete set null,
    -- Dosatore: kg quando è pieno (per stimare livello e consumo dalle cariche).
    capienza numeric,
    -- Chiusure: giorno e mese entro cui fare la voce ogni anno (l'anno non conta).
    entro date
);
alter table tipologie add column if not exists descrizione text not null default '';
alter table tipologie add column if not exists passaggi jsonb not null default '[]';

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
    -- Temperature richieste in quel momento (letture automatiche): { "sala": 20, "cucina": 13, "piscina": 28 }
    richieste jsonb not null default '{}',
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
-- Chiudi casa: le cose da fare prima di partire. Si conserva solo la chiusura in corso (o l'ultima).
-- Le voci le cambia chi può modificare; spuntare e ricominciare lo può fare ogni familiare,
-- con le due funzioni qui sotto (che toccano solo le spunte e mettono il nome di chi spunta).
-- ---------------------------------------------------------------------
create table if not exists chiusura_voci (
    id uuid primary key default gen_random_uuid(),
    zona text not null default '',
    testo text not null,
    nota text not null default '',
    ordine int not null default 0,
    fatta_il timestamptz,
    fatta_da text not null default ''
);

create or replace function chiusura_segna(voce uuid, fatta boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
    if not is_membro() then raise exception 'Non autorizzato'; end if;
    update chiusura_voci
       set fatta_il = case when fatta then now() end,
           fatta_da = case when fatta then coalesce((select nullif(nome, '') from membri where lower(email) = email_corrente()), email_corrente(), '') else '' end
     where id = voce;
end $$;

create or replace function chiusura_azzera() returns void
language plpgsql security definer set search_path = public as $$
begin
    if not is_membro() then raise exception 'Non autorizzato'; end if;
    update chiusura_voci set fatta_il = null, fatta_da = '' where fatta_il is not null;
end $$;

revoke all on function chiusura_segna(uuid, boolean), chiusura_azzera() from public, anon;
grant execute on function chiusura_segna(uuid, boolean), chiusura_azzera() to authenticated;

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
        'letture_deposito', 'bollette', 'impostazioni', 'riscaldamento', 'chiusura_voci',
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
-- Caldaia ETA: letture dal pannello ETAtouch (sola lettura), inviate da un dispositivo allo chalet
-- (Mac, iPhone, Raspberry Pi) con raccoglitore/caldaia.py. L'elenco dei valori è privato: aggiornamento-32b.
-- ---------------------------------------------------------------------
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

-- Temperature richieste dai valori della caldaia (stanza_<k>_richiesta e piscina_richiesta).
create or replace function caldaia_richieste(valori jsonb) returns jsonb
language sql immutable set search_path = public as $$
    select coalesce(jsonb_object_agg(nome, valore), '{}') from (
        select substring(key from '^stanza_(.*)_richiesta$') as nome, value as valore
          from jsonb_each(coalesce(valori, '{}')) where key ~ '^stanza_.*_richiesta$' and jsonb_typeof(value) = 'number'
        union all
        select 'piscina', valori -> 'piscina_richiesta' where jsonb_typeof(valori -> 'piscina_richiesta') = 'number'
    ) r
$$;

-- Le letture automatiche prendono le richieste dall'ultima lettura della caldaia (appena salvata, stessa chiamata).
create or replace function letture_deposito_richieste() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if coalesce(new.richieste, '{}') = '{}' then
        select caldaia_richieste(valori) into new.richieste
          from caldaia_stato where id = 1 and momento between new.momento - interval '15 minutes' and new.momento + interval '15 minutes';
        new.richieste := coalesce(new.richieste, '{}');
    end if;
    return new;
end $$;
drop trigger if exists letture_deposito_richieste on letture_deposito;
create trigger letture_deposito_richieste before insert on letture_deposito
    for each row execute function letture_deposito_richieste();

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

-- Le due funzioni del raccoglitore si possono chiamare con la chiave pubblica dell'app, ma funzionano solo con la chiave segreta.
grant execute on function caldaia_elenco(text) to anon, authenticated;
grant execute on function caldaia_ricevi(text, jsonb, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Luci CAME Domotic (sola lettura): la ESP32 allo chalet chiede al server CAME l'elenco delle luci
-- (solo accesso, light_list_req, uscita: nessun comando) e invia la risposta così com'è a luci_ricevi.
-- "luci" è lo stato attuale; "luci_eventi" ogni accensione e spegnimento (per "accesa da" e lo storico).
-- ---------------------------------------------------------------------
create table if not exists luci (
    act_id int primary key,
    nome text not null default '',
    acceso boolean not null default false,
    dal timestamptz,                 -- da quando è in questo stato (accesa / spenta)
    letto timestamptz,               -- ultima lettura dal server CAME
    ordine int not null default 0
);
create table if not exists luci_eventi (
    id bigint generated always as identity primary key,
    act_id int not null,
    acceso boolean not null,
    momento timestamptz not null default now()
);
create index if not exists luci_eventi_momento on luci_eventi (momento);

-- I familiari leggono; nessuno scrive dall'app (scrive solo luci_ricevi).
do $$
declare tabella text;
begin
    foreach tabella in array array['luci', 'luci_eventi'] loop
        execute format('alter table %I enable row level security', tabella);
        execute format('drop policy if exists "lettura familiari" on %I', tabella);
        execute format('create policy "lettura familiari" on %I for select using (is_membro())', tabella);
    end loop;
    begin alter publication supabase_realtime add table luci; exception when duplicate_object then null; end;
end $$;

-- Risposta del server CAME a light_list_req: { "cmd_name": "light_list_resp", "array": [{ "act_id": 1, "name": "…", "status": 0 }, …] }.
-- Stessa chiave del raccoglitore della caldaia.
create or replace function luci_ricevi(chiave text, risposta jsonb, fonte text default '') returns text
language plpgsql security definer set search_path = public as $$
declare
    e jsonb;
    lid int;
    acc boolean;
    prima luci%rowtype;
    n int := 0;
    accese int := 0;
begin
    if not caldaia_chiave_valida(chiave) then raise exception 'Chiave non valida'; end if;
    if jsonb_typeof(risposta -> 'array') <> 'array' then raise exception 'Risposta senza elenco delle luci'; end if;
    for e in select * from jsonb_array_elements(risposta -> 'array') loop
        continue when (e ->> 'act_id') is null;
        lid := (e ->> 'act_id')::int;
        acc := coalesce((e ->> 'status')::int, 0) <> 0;
        select * into prima from luci where act_id = lid;
        if not found then
            insert into luci (act_id, nome, acceso, dal, letto, ordine) values (lid, coalesce(e ->> 'name', ''), acc, now(), now(), lid);
            insert into luci_eventi (act_id, acceso) values (lid, acc);
        elsif prima.acceso <> acc then
            update luci set acceso = acc, dal = now(), letto = now(), nome = coalesce(e ->> 'name', nome) where act_id = lid;
            insert into luci_eventi (act_id, acceso) values (lid, acc);
        else
            update luci set letto = now(), nome = coalesce(e ->> 'name', nome) where act_id = lid;
        end if;
        n := n + 1;
        if acc then accese := accese + 1; end if;
    end loop;
    delete from luci_eventi where momento < now() - interval '400 days';
    return format('ok: %s luci, %s accese', n, accese);
end $$;
revoke execute on function luci_ricevi(text, jsonb, text) from public;
grant execute on function luci_ricevi(text, jsonb, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Backup automatico ogni 15 giorni (pg_cron: il 1° e il 16 di ogni mese, di notte).
-- Contiene tutti i dati dell'app, compresi fotovoltaico e stato della caldaia; non i PDF e le foto
-- e non lo storico delle letture della caldaia (ogni 10 minuti: troppo grande da copiare ogni volta).
-- Si tengono gli ultimi 24 backup (circa un anno). Senza le curve del fotovoltaico e gli eventi delle luci (aggiornamento 47).
-- Si leggono dall'app (Impostazioni → Backup); li scrive solo la funzione qui sotto.
-- ---------------------------------------------------------------------
create table if not exists backup_automatici (
    id bigint generated always as identity primary key,
    momento timestamptz not null default now(),
    impronta text not null,          -- md5 dei dati, per capire se due backup sono uguali
    righe int not null default 0,
    dati jsonb not null              -- { "tabella": [righe], … }
);
create index if not exists backup_automatici_momento on backup_automatici (momento desc);
alter table backup_automatici enable row level security;
drop policy if exists "lettura familiari" on backup_automatici;
create policy "lettura familiari" on backup_automatici for select using (is_membro());

-- ---------------------------------------------------------------------
-- Acqua (impianto idraulico): contatori, letture semestrali con foto e bollette dell'acqua.
-- ---------------------------------------------------------------------
create table if not exists contatori (
    id uuid primary key default gen_random_uuid(),
    operazione_id uuid references operazioni(id) on delete cascade,
    nome text not null default '',
    unita text not null default 'm³',
    -- Promemoria: ogni quanti mesi leggere il contatore (0 = nessun avviso) e un memo libero (es. a chi mandare la foto).
    mesi_promemoria int not null default 6,
    memo text not null default '',
    ordine int not null default 0
);

create table if not exists letture_contatori (
    id uuid primary key default gen_random_uuid(),
    contatore_id uuid references contatori(id) on delete cascade,
    data date not null default current_date,
    valore numeric not null,
    -- Foto del contatore: [{ "percorso": "…", "nome": "…" }]
    allegati jsonb not null default '[]',
    note text not null default ''
);
create index if not exists letture_contatori_contatore on letture_contatori (contatore_id, data);

-- Bollette dell'acqua: per ora i campi essenziali; si arricchiscono quando arriva la prima fattura.
create table if not exists bollette_acqua (
    id uuid primary key default gen_random_uuid(),
    operazione_id uuid references operazioni(id) on delete cascade,
    data date not null default current_date,
    dal date,
    al date,
    importo numeric,
    m3 numeric,
    -- Contatore della bolletta (null = entrambi o non indicato).
    contatore_id uuid references contatori(id) on delete set null,
    fornitore text not null default '',
    allegati jsonb not null default '[]',
    note text not null default ''
);

-- Regole di accesso: i familiari leggono, gli editor modificano; aggiornamenti in tempo reale.
do $$
declare tabella text;
begin
    foreach tabella in array array['contatori', 'letture_contatori', 'bollette_acqua'] loop
        execute format('alter table %I enable row level security', tabella);
        execute format('drop policy if exists "lettura familiari" on %I', tabella);
        execute format('drop policy if exists "modifica editor" on %I', tabella);
        execute format('create policy "lettura familiari" on %I for select using (is_membro())', tabella);
        execute format('create policy "modifica editor" on %I for all using (is_editor()) with check (is_editor())', tabella);
        begin
            execute format('alter publication supabase_realtime add table %I', tabella);
        exception when duplicate_object then null;
        end;
    end loop;
end $$;


create or replace function backup_automatico() returns text
language plpgsql security definer set search_path = public as $$
declare
    tabelle text[] := array[
        'membri', 'sezioni', 'contatti', 'documenti', 'contratti', 'prodotti', 'movimenti',
        'operazioni', 'tipologie', 'interventi', 'misure_ph', 'processi_acqua', 'svuotamenti_cenere',
        'letture_deposito', 'bollette', 'impostazioni', 'riscaldamento',
        'fotovoltaico_giorni', 'fotovoltaico_stato', 'fotovoltaico_mesi', 'caldaia_variabili', 'caldaia_stato', 'chiusura_voci', 'luci',
        'contatori', 'letture_contatori', 'bollette_acqua'];
    t text;
    parte jsonb;
    tutto jsonb := '{}';
    n int := 0;
    nuova text;
begin
    foreach t in array tabelle loop
        continue when to_regclass('public.' || t) is null;
        -- Righe in un ordine fisso: la stessa tabella dà sempre la stessa impronta. Il fotovoltaico senza la curva del giorno.
        execute format('select coalesce(jsonb_agg(r order by r::text), ''[]'') from (select to_jsonb(x) - ''curva'' as r from %I x) y', t) into parte;
        tutto := tutto || jsonb_build_object(t, parte);
        n := n + jsonb_array_length(parte);
    end loop;

    nuova := md5(tutto::text);
    insert into backup_automatici (impronta, righe, dati) values (nuova, n, tutto);
    -- Pulizia: restano gli ultimi 24 backup (circa un anno).
    delete from backup_automatici where id not in (select id from backup_automatici order by momento desc limit 24);
    return 'salvato (' || n || ' righe)';
end $$;
revoke all on function backup_automatico() from public, anon, authenticated;

do $$
begin
    perform cron.unschedule('backup') where exists (select 1 from cron.job where jobname = 'backup');
    perform cron.schedule('backup', '0 2 1,16 * *', 'select public.backup_automatico()');
end $$;

-- ---------------------------------------------------------------------
-- "Risveglio": usata dal controllo automatico settimanale di GitHub
-- per evitare che il progetto gratuito venga sospeso per inattività.
-- ---------------------------------------------------------------------
create or replace function risveglio() returns text
language sql stable security definer set search_path = public as $$
    select 'ok ' || (select count(*) from sezioni)::text
$$;
grant execute on function risveglio() to anon;

-- ---------------------------------------------------------------------
-- Notifiche push (aggiornamento 45)
-- ---------------------------------------------------------------------
create table if not exists notifiche_iscrizioni (
    id uuid primary key default gen_random_uuid(),
    email text not null default '',
    endpoint text not null unique,
    p256dh text not null,
    auth text not null,
    dispositivo text not null default '',
    creata timestamptz not null default now()
);

alter table notifiche_iscrizioni enable row level security;
drop policy if exists "le mie iscrizioni" on notifiche_iscrizioni;
create policy "le mie iscrizioni" on notifiche_iscrizioni for all
    using (is_membro() and lower(email) = email_corrente())
    with check (is_membro() and lower(email) = email_corrente());

create table if not exists notifiche_inviate (
    chiave text primary key,
    titolo text not null default '',
    inviata timestamptz not null default now()
);
-- Nessuna regola di accesso: la usa solo la funzione (con la chiave di servizio).
alter table notifiche_inviate enable row level security;

-- =====================================================================
-- Manutenzione nel tempo (aggiornamento 47)
-- =====================================================================
-- ---------------------------------------------------------------------
-- Storico della caldaia diradato: la prima lettura di ogni intervallo di "minuti" minuti, in ordine di tempo.
-- Rispetta le regole di accesso della tabella (solo i familiari).
-- ---------------------------------------------------------------------
create or replace function caldaia_storico(da timestamptz, minuti int default 20)
returns setof caldaia_letture
language sql stable as $$
    select distinct on (floor(extract(epoch from momento) / (greatest(minuti, 1) * 60))) *
      from caldaia_letture
     where momento >= da
     order by floor(extract(epoch from momento) / (greatest(minuti, 1) * 60)), momento, id
$$;
grant execute on function caldaia_storico(timestamptz, int) to authenticated;

-- ---------------------------------------------------------------------
-- Pulizia notturna degli storici automatici.
-- ---------------------------------------------------------------------
create or replace function pulizia_storici() returns text
language plpgsql security definer set search_path = public as $$
declare
    caldaia int;
    silo int;
begin
    -- Caldaia: oltre i 60 giorni (i grafici dell'app ne usano al massimo 30) resta la prima lettura di ogni ora.
    delete from caldaia_letture c
     where c.momento < now() - interval '60 days'
       and exists (select 1 from caldaia_letture d
                    where d.momento >= date_trunc('hour', c.momento) and d.momento < c.momento);
    get diagnostics caldaia = row_count;

    -- Silo: oltre i 400 giorni resta la prima lettura automatica di ogni giorno (per i totali mensili basta).
    delete from letture_deposito l
     where l.note = 'Lettura automatica dalla caldaia'
       and l.momento < now() - interval '400 days'
       and exists (select 1 from letture_deposito m
                    where m.prodotto_id = l.prodotto_id and m.note = l.note
                      and m.momento >= date_trunc('day', l.momento) and m.momento < l.momento);
    get diagnostics silo = row_count;

    -- Eventi delle luci: già tenuti per 400 giorni da luci_ricevi; qui per sicurezza se le luci non inviano più.
    delete from luci_eventi where momento < now() - interval '400 days';

    return 'tolte ' || caldaia || ' letture della caldaia e ' || silo || ' del silo';
end $$;
revoke all on function pulizia_storici() from public, anon, authenticated;

do $$
begin
    perform cron.unschedule('pulizia') where exists (select 1 from cron.job where jobname = 'pulizia');
    perform cron.schedule('pulizia', '30 3 * * *', 'select public.pulizia_storici()');
end $$;

-- ---------------------------------------------------------------------
-- Stato del sistema: spazio usato e ultimi dati arrivati. Per i familiari e per la funzione delle notifiche.
-- ---------------------------------------------------------------------
create or replace function stato_sistema() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    if not (is_membro() or coalesce(auth.role(), '') = 'service_role') then raise exception 'Non autorizzato'; end if;
    return jsonb_build_object(
        'database', pg_database_size(current_database()),
        'file', (select coalesce(sum((metadata ->> 'size')::bigint), 0) from storage.objects where bucket_id = 'file'),
        'tabelle', (select jsonb_object_agg(c.relname, pg_total_relation_size(c.oid))
                      from pg_class c join pg_namespace s on s.oid = c.relnamespace
                     where s.nspname = 'public' and c.relkind = 'r'),
        'ultimo_backup', (select max(momento) from backup_automatici),
        'ultima_caldaia', (select momento from caldaia_stato where id = 1),
        'ultimo_fotovoltaico', (select aggiornato from fotovoltaico_stato where id = 1),
        'ultime_luci', (select max(letto) from luci)
    );
end $$;
revoke all on function stato_sistema() from public, anon;
grant execute on function stato_sistema() to authenticated, service_role;
