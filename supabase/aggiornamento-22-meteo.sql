-- Aggiornamento 22 – Impostazioni condivise (per ora: i controlli da fare quando è previsto gelo).
-- Da eseguire una volta: SQL Editor → New query → incolla tutto → Run. Si può rieseguire.
create table if not exists impostazioni (
    id uuid primary key default gen_random_uuid(),
    chiave text not null unique,
    valore jsonb not null default '{}'
);
alter table impostazioni enable row level security;
drop policy if exists "lettura familiari" on impostazioni;
drop policy if exists "modifica editor" on impostazioni;
create policy "lettura familiari" on impostazioni for select using (is_membro());
create policy "modifica editor" on impostazioni for all using (is_editor()) with check (is_editor());
do $$ begin alter publication supabase_realtime add table impostazioni; exception when duplicate_object then null; end $$;

-- Controlli iniziali quando gela: grondaie e pannelli solari.
insert into impostazioni (chiave, valore)
values ('gelo', '{"voci": ["Verifica grondaie", "Verifica pannelli solari"], "spunte": {}}')
on conflict (chiave) do nothing;
