-- Aggiornamento 47: manutenzione nel tempo, per restare nei limiti del piano gratuito di Supabase
-- (500 MB di database, 1 GB di file, traffico mensile limitato) anche dopo anni di letture automatiche.
-- • caldaia_storico: lo storico della caldaia "diradato" (una lettura ogni N minuti) per i grafici dell'app,
--   invece di scaricare tutte le letture (una ogni 10 minuti).
-- • pulizia_storici, ogni notte: le letture della caldaia più vecchie di 60 giorni restano una all'ora;
--   le letture automatiche del silo più vecchie di 400 giorni restano una al giorno (quelle a mano restano tutte).
-- • backup automatico senza le curve giornaliere del fotovoltaico e senza gli eventi delle luci (dati automatici e voluminosi).
-- • stato_sistema: spazio usato (database e file), da Impostazioni → Stato del sistema e dalla funzione delle notifiche.
-- Solo lettura sugli impianti: nessun comando. Si può rieseguire.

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
-- Backup automatico (stesso calendario: il 1° e il 16 di ogni mese), più leggero:
-- senza le curve di potenza del fotovoltaico e senza gli eventi delle luci.
-- ---------------------------------------------------------------------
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

-- Prima pulizia subito (può richiedere qualche secondo se lo storico è grande).
select pulizia_storici();
