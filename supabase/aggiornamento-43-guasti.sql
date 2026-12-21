-- Aggiornamento 43: segnalazione guasti.
-- Chiunque della famiglia (anche in sola lettura) può segnalare un guasto con foto e segnarlo risolto;
-- gli editor possono anche modificarlo o eliminarlo. Si può rieseguire.

create table if not exists guasti (
    id uuid primary key default gen_random_uuid(),
    sezione_id uuid references sezioni(id) on delete cascade,
    titolo text not null default '',
    descrizione text not null default '',
    -- 'aperto' | 'risolto'
    stato text not null default 'aperto',
    -- Foto: [{ "percorso": "…", "nome": "…" }]
    allegati jsonb not null default '[]',
    aperto_il timestamptz not null default now(),
    aperto_da text not null default '',
    aperto_email text not null default '',
    risolto_il timestamptz,
    risolto_da text not null default '',
    soluzione text not null default ''
);
create index if not exists guasti_sezione on guasti (sezione_id, stato);

alter table guasti enable row level security;
drop policy if exists "lettura familiari" on guasti;
drop policy if exists "segnalazione familiari" on guasti;
drop policy if exists "aggiornamento familiari" on guasti;
drop policy if exists "modifica editor" on guasti;
create policy "lettura familiari" on guasti for select using (is_membro());
-- Segnalare e aggiornare (es. segnare risolto): tutti i familiari.
create policy "segnalazione familiari" on guasti for insert with check (is_membro());
create policy "aggiornamento familiari" on guasti for update using (is_membro()) with check (is_membro());
-- Eliminare: solo gli editor.
create policy "modifica editor" on guasti for delete using (is_editor());

do $$ begin
    alter publication supabase_realtime add table guasti;
exception when duplicate_object then null;
end $$;

-- Foto dei guasti: anche chi è in sola lettura può caricarle, ma solo nella cartella guasti/.
drop policy if exists "foto guasti familiari" on storage.objects;
create policy "foto guasti familiari" on storage.objects
    for insert with check (bucket_id = 'file' and is_membro() and name like 'guasti/%');
