-- Aggiornamento 35: Chiudi casa (lista delle cose da fare prima di partire, spunte condivise).
-- Da eseguire una volta nell'editor SQL di Supabase. Si può rieseguire senza danni.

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

-- Regole di accesso: i familiari leggono, gli editor modificano le voci; aggiornamenti in tempo reale.
alter table chiusura_voci enable row level security;
drop policy if exists "lettura familiari" on chiusura_voci;
drop policy if exists "modifica editor" on chiusura_voci;
create policy "lettura familiari" on chiusura_voci for select using (is_membro());
create policy "modifica editor" on chiusura_voci for all using (is_editor()) with check (is_editor());
do $$ begin
    alter publication supabase_realtime add table chiusura_voci;
exception when duplicate_object then null;
end $$;

-- Backup automatico: anche le voci della chiusura.
create or replace function backup_automatico() returns text
language plpgsql security definer set search_path = public as $$
declare
    tabelle text[] := array[
        'membri', 'sezioni', 'contatti', 'documenti', 'contratti', 'prodotti', 'movimenti',
        'operazioni', 'tipologie', 'interventi', 'misure_ph', 'processi_acqua', 'svuotamenti_cenere',
        'letture_deposito', 'bollette', 'impostazioni', 'riscaldamento',
        'fotovoltaico_giorni', 'fotovoltaico_stato', 'fotovoltaico_mesi', 'caldaia_variabili', 'caldaia_stato', 'chiusura_voci'];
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
