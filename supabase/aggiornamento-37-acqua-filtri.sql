-- Aggiornamento 37: Impianto idraulico — Filtri (più filtri con manuale di pulizia e registro) e Acqua
-- (contatori con letture semestrali e foto, bollette dell'acqua).
-- Da eseguire una volta nell'editor SQL di Supabase. Si può rieseguire senza danni.

-- ---------------------------------------------------------------------
-- Filtri: ogni filtro è una "tipologia" dell'operazione Filtri, con il suo manuale di pulizia
-- (descrizione e passaggi con foto: [{ "testo": "…", "foto": "percorso" | null }]).
-- Le puliture sono interventi con la tipologia del filtro; mesi_avviso = ogni quanto pulirlo.
-- ---------------------------------------------------------------------
alter table tipologie add column if not exists descrizione text not null default '';
alter table tipologie add column if not exists passaggi jsonb not null default '[]';

-- ---------------------------------------------------------------------
-- Acqua: contatori, letture (m³, con foto) e bollette.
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

-- ---------------------------------------------------------------------
-- Dati: nell'Impianto idraulico il riquadro "Filtro…" diventa "Filtri" con tre filtri,
-- e si crea l'operazione "Acqua" con i due contatori. Rieseguendo non si duplica niente.
-- ---------------------------------------------------------------------
do $$
declare
    idraulico uuid;
    filtri uuid;
    acqua uuid;
    dosatore uuid;
    spostati int;
begin
    select id into idraulico from sezioni where icona = 'goccia' or nome ilike '%idraulic%' order by (icona = 'goccia') desc, ordine limit 1;
    if idraulico is null then
        raise notice 'Impianto idraulico non trovato: niente da fare.';
        return;
    end if;

    -- Filtri: prima un'operazione già trasformata, poi quella che si chiama "filtro…" (non le Manutenzioni).
    select id into filtri from operazioni where sezione_id = idraulico and tipo = 'filtri' limit 1;
    if filtri is null then
        select id into filtri from operazioni
         where sezione_id = idraulico and titolo ilike '%filtr%' and tipo not in ('storico', 'bollette')
         order by ordine limit 1;
        if filtri is not null then
            raise notice 'Trovata l''operazione "%" (tipo %): diventa "Filtri".',
                (select titolo from operazioni where id = filtri), (select tipo from operazioni where id = filtri);
            update operazioni set titolo = 'Filtri', tipo = 'filtri' where id = filtri;
        else
            raise notice 'Nessuna operazione "Filtro" trovata: creo "Filtri".';
            insert into operazioni (sezione_id, titolo, tipo, ordine, descrizione, passaggi)
            values (idraulico, 'Filtri', 'filtri', coalesce((select max(ordine) + 1 from operazioni where sezione_id = idraulico), 0),
                    'I filtri dell''acqua della casa: per ognuno come si pulisce e quando è stato pulito.', '{}')
            returning id into filtri;
        end if;
    end if;

    -- I tre filtri (se mancano), ogni 6 mesi.
    if not exists (select 1 from tipologie where operazione_id = filtri and nome = 'Dosatore polifosfati') then
        insert into tipologie (operazione_id, nome, mesi_avviso, ordine) values (filtri, 'Dosatore polifosfati', 6, 0);
    end if;
    if not exists (select 1 from tipologie where operazione_id = filtri and nome in ('Filtro ingresso acqua 1', 'Filtro H2O sanitaria')) then
        insert into tipologie (operazione_id, nome, mesi_avviso, ordine) values (filtri, 'Filtro ingresso acqua 1', 6, 1);
    end if;
    if not exists (select 1 from tipologie where operazione_id = filtri and nome in ('Filtro ingresso acqua 2', 'Filtro H2O giardino')) then
        insert into tipologie (operazione_id, nome, mesi_avviso, ordine) values (filtri, 'Filtro ingresso acqua 2', 6, 2);
    end if;
    select id into dosatore from tipologie where operazione_id = filtri and nome = 'Dosatore polifosfati';

    -- Le date già segnate nel vecchio filtro diventano quelle del dosatore; le vecchie tipologie vuote si tolgono.
    update interventi set tipologia_id = dosatore
     where operazione_id = filtri
       and (tipologia_id is null or tipologia_id not in
            (select id from tipologie where operazione_id = filtri and nome in ('Dosatore polifosfati', 'Filtro ingresso acqua 1', 'Filtro ingresso acqua 2', 'Filtro H2O sanitaria', 'Filtro H2O giardino')));
    get diagnostics spostati = row_count;
    if spostati > 0 then raise notice 'Interventi spostati sul Dosatore polifosfati: %', spostati; end if;
    delete from tipologie t
     where t.operazione_id = filtri
       and t.nome not in ('Dosatore polifosfati', 'Filtro ingresso acqua 1', 'Filtro ingresso acqua 2', 'Filtro H2O sanitaria', 'Filtro H2O giardino')
       and not exists (select 1 from interventi i where i.tipologia_id = t.id);

    -- Acqua: operazione con i due contatori.
    select id into acqua from operazioni where sezione_id = idraulico and tipo = 'acqua' limit 1;
    if acqua is null then
        insert into operazioni (sezione_id, titolo, tipo, ordine, icona, descrizione, passaggi)
        values (idraulico, 'Acqua', 'acqua', coalesce((select max(ordine) + 1 from operazioni where sezione_id = idraulico), 0), 'goccia',
                'Letture dei contatori ogni 6 mesi (valore in m³ e foto da inviare) e bollette dell''acqua.', '{}')
        returning id into acqua;
    end if;
    if not exists (select 1 from contatori where operazione_id = acqua and nome = 'Contatore H2O sanitaria') then
        insert into contatori (operazione_id, nome, ordine) values (acqua, 'Contatore H2O sanitaria', 0);
    end if;
    if not exists (select 1 from contatori where operazione_id = acqua and nome = 'Contatore H2O giardino') then
        insert into contatori (operazione_id, nome, ordine) values (acqua, 'Contatore H2O giardino', 1);
    end if;
end $$;

-- Backup automatico: anche contatori, letture e bollette dell'acqua.
create or replace function backup_automatico() returns text
language plpgsql security definer set search_path = public as $$
declare
    tabelle text[] := array[
        'membri', 'sezioni', 'contatti', 'documenti', 'contratti', 'prodotti', 'movimenti',
        'operazioni', 'tipologie', 'interventi', 'misure_ph', 'processi_acqua', 'svuotamenti_cenere',
        'letture_deposito', 'bollette', 'impostazioni', 'riscaldamento',
        'fotovoltaico_giorni', 'fotovoltaico_stato', 'fotovoltaico_mesi', 'caldaia_variabili', 'caldaia_stato', 'chiusura_voci', 'luci', 'luci_eventi',
        'contatori', 'letture_contatori', 'bollette_acqua'];
    t text;
    parte jsonb;
    tutto jsonb := '{}';
    n int := 0;
    nuova text;
begin
    foreach t in array tabelle loop
        continue when to_regclass('public.' || t) is null;
        -- Righe in un ordine fisso: la stessa tabella dà sempre la stessa impronta.
        execute format('select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text), ''[]'') from %I x', t) into parte;
        tutto := tutto || jsonb_build_object(t, parte);
        n := n + jsonb_array_length(parte);
    end loop;

    nuova := md5(tutto::text);
    insert into backup_automatici (impronta, righe, dati) values (nuova, n, tutto);
    -- Pulizia: restano gli ultimi 24 backup.
    delete from backup_automatici where id not in (select id from backup_automatici order by momento desc limit 24);
    return 'salvato (' || n || ' righe)';
end $$;
