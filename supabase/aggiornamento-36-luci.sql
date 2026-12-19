-- Aggiornamento 36: luci CAME in sola lettura (stato attuale e storico di accensioni e spegnimenti).
-- Da eseguire una volta nell'editor SQL di Supabase, dopo il 35. Si può rieseguire senza danni.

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

-- Backup automatico: anche le luci.
create or replace function backup_automatico() returns text
language plpgsql security definer set search_path = public as $$
declare
    tabelle text[] := array[
        'membri', 'sezioni', 'contatti', 'documenti', 'contratti', 'prodotti', 'movimenti',
        'operazioni', 'tipologie', 'interventi', 'misure_ph', 'processi_acqua', 'svuotamenti_cenere',
        'letture_deposito', 'bollette', 'impostazioni', 'riscaldamento',
        'fotovoltaico_giorni', 'fotovoltaico_stato', 'fotovoltaico_mesi', 'caldaia_variabili', 'caldaia_stato', 'chiusura_voci', 'luci', 'luci_eventi'];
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
