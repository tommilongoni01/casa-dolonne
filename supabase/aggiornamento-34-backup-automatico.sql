-- =====================================================================
-- Aggiornamento 34: backup automatico dei dati ogni 15 minuti in Supabase
-- (solo se qualcosa è cambiato). Si può rieseguire senza problemi.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Backup automatico ogni 15 minuti (pg_cron), solo se qualcosa è cambiato.
-- Contiene i dati scritti dalla famiglia (non i PDF e le foto, non le tabelle riempite in automatico
-- da fotovoltaico e caldaia, che nessuno può modificare dall'app).
-- Si tengono: tutti quelli degli ultimi 2 giorni, poi l'ultimo di ogni giorno per 60 giorni.
-- Si leggono dall'app (Impostazioni → Backup); li scrive solo la funzione qui sotto.
-- ---------------------------------------------------------------------
create table if not exists backup_automatici (
    id bigint generated always as identity primary key,
    momento timestamptz not null default now(),
    impronta text not null,          -- md5 dei dati: se non cambia, non si salva un nuovo backup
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
        'letture_deposito', 'bollette', 'impostazioni', 'riscaldamento'];
    t text;
    parte jsonb;
    tutto jsonb := '{}';
    n int := 0;
    nuova text;
begin
    -- Pulizia: dopo 2 giorni resta solo l'ultimo backup di ogni giorno, dopo 60 giorni niente.
    delete from backup_automatici where momento < now() - interval '60 days';
    delete from backup_automatici b
     where b.momento < now() - interval '2 days'
       and exists (select 1 from backup_automatici c
                    where (c.momento at time zone 'Europe/Rome')::date = (b.momento at time zone 'Europe/Rome')::date
                      and c.momento > b.momento);

    foreach t in array tabelle loop
        continue when to_regclass('public.' || t) is null;
        -- Righe in un ordine fisso: la stessa tabella dà sempre la stessa impronta.
        execute format('select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text), ''[]'') from %I x', t) into parte;
        tutto := tutto || jsonb_build_object(t, parte);
        n := n + jsonb_array_length(parte);
    end loop;

    nuova := md5(tutto::text);
    if nuova = (select impronta from backup_automatici order by momento desc limit 1) then return 'invariato'; end if;
    insert into backup_automatici (impronta, righe, dati) values (nuova, n, tutto);
    return 'salvato (' || n || ' righe)';
end $$;
revoke all on function backup_automatico() from public, anon, authenticated;

do $$
begin
    perform cron.unschedule('backup') where exists (select 1 from cron.job where jobname = 'backup');
    perform cron.schedule('backup', '*/15 * * * *', 'select public.backup_automatico()');
end $$;

-- Primo backup subito, per controllare che funzioni.
select backup_automatico() as primo_backup;
