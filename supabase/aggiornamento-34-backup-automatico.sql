-- =====================================================================
-- Aggiornamento 34: backup automatico dei dati ogni 15 giorni in Supabase.
-- Si può rieseguire senza problemi.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Backup automatico ogni 15 giorni (pg_cron: il 1° e il 16 di ogni mese, di notte).
-- Contiene tutti i dati dell'app, compresi fotovoltaico e stato della caldaia; non i PDF e le foto
-- e non lo storico delle letture della caldaia (ogni 10 minuti: troppo grande da copiare ogni volta).
-- Si tengono gli ultimi 24 backup (circa un anno).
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

create or replace function backup_automatico() returns text
language plpgsql security definer set search_path = public as $$
declare
    tabelle text[] := array[
        'membri', 'sezioni', 'contatti', 'documenti', 'contratti', 'prodotti', 'movimenti',
        'operazioni', 'tipologie', 'interventi', 'misure_ph', 'processi_acqua', 'svuotamenti_cenere',
        'letture_deposito', 'bollette', 'impostazioni', 'riscaldamento',
        'fotovoltaico_giorni', 'fotovoltaico_stato', 'fotovoltaico_mesi', 'caldaia_variabili', 'caldaia_stato'];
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
revoke all on function backup_automatico() from public, anon, authenticated;

do $$
begin
    perform cron.unschedule('backup') where exists (select 1 from cron.job where jobname = 'backup');
    perform cron.schedule('backup', '0 2 1,16 * *', 'select public.backup_automatico()');
end $$;

-- Se era già stata lanciata la prima versione (ogni 15 minuti): via le copie di questi giorni.
delete from backup_automatici where momento > now() - interval '3 days';
-- Primo backup subito, per controllare che funzioni.
select backup_automatico() as primo_backup;
