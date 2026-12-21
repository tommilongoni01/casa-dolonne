-- Aggiornamento 45: notifiche push sull'iPhone (web app aggiunta alla schermata Home).
-- • notifiche_iscrizioni: i dispositivi che hanno attivato le notifiche (ognuno vede e toglie solo le sue).
-- • notifiche_inviate: gli avvisi già notificati, così ognuno arriva una volta sola.
-- La funzione "notifiche" (supabase/functions/notifiche) controlla gli avvisi e invia le notifiche;
-- la pianificazione ogni 15 minuti è in fondo (da completare con l'indirizzo e il segreto, vedi LEGGIMI).
-- Solo lettura sugli impianti: nessun comando, si leggono i dati già salvati. Si può rieseguire.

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

-- ---------------------------------------------------------------------
-- Pianificazione ogni 15 minuti (estensioni pg_cron e pg_net: Database → Extensions).
-- Sostituisci INDIRIZZO_PROGETTO (es. afhg….supabase.co) e SEGRETO_NOTIFICHE (lo stesso messo
-- nei Secrets della funzione) e togli i due trattini davanti alle righe qui sotto.
-- ---------------------------------------------------------------------
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
-- select cron.unschedule('notifiche-casa') where exists (select 1 from cron.job where jobname = 'notifiche-casa');
-- select cron.schedule('notifiche-casa', '*/15 * * * *', $$
--     select net.http_post(
--         url := 'https://INDIRIZZO_PROGETTO/functions/v1/notifiche',
--         headers := jsonb_build_object('Content-Type', 'application/json', 'x-segreto', 'SEGRETO_NOTIFICHE'),
--         body := '{}'::jsonb
--     );
-- $$);
