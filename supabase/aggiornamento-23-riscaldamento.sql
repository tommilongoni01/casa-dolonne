-- Aggiornamento 23 – Stanze del riscaldamento (Acceso / Antigelo / Spento), con la cronologia dei cambi.
-- Ogni riga è lo stato di tutte le stanze dopo un cambio: { "sala": "on", "studio": "antigelo", ... }.
-- Da eseguire una volta: SQL Editor → New query → incolla tutto → Run. Si può rieseguire.
create table if not exists riscaldamento (
    id uuid primary key default gen_random_uuid(),
    momento timestamptz not null default now(),
    stanze jsonb not null default '{}',
    autore text not null default '',
    note text not null default ''
);
alter table riscaldamento enable row level security;
drop policy if exists "lettura familiari" on riscaldamento;
drop policy if exists "modifica editor" on riscaldamento;
create policy "lettura familiari" on riscaldamento for select using (is_membro());
create policy "modifica editor" on riscaldamento for all using (is_editor()) with check (is_editor());
do $$ begin alter publication supabase_realtime add table riscaldamento; exception when duplicate_object then null; end $$;
