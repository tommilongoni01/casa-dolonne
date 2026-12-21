-- Aggiornamento 44: carta d'identità degli impianti e garanzie.
-- Ogni impianto può avere uno o più apparecchi (es. pompa di calore: unità esterna e interna)
-- con marca, modello, matricola, anno, installatore, foto della targhetta e scadenza della garanzia
-- (avviso 60 giorni prima). Si può rieseguire.

create table if not exists apparecchi (
    id uuid primary key default gen_random_uuid(),
    sezione_id uuid references sezioni(id) on delete cascade,
    nome text not null default '',
    marca text not null default '',
    modello text not null default '',
    matricola text not null default '',
    anno int,
    installatore text not null default '',
    installato_il date,
    garanzia_fino date,
    -- Foto della targhetta, certificato di garanzia, dichiarazione di conformità: [{ "percorso": "…", "nome": "…" }]
    allegati jsonb not null default '[]',
    note text not null default '',
    ordine int not null default 0
);
create index if not exists apparecchi_sezione on apparecchi (sezione_id, ordine);

alter table apparecchi enable row level security;
drop policy if exists "lettura familiari" on apparecchi;
drop policy if exists "modifica editor" on apparecchi;
create policy "lettura familiari" on apparecchi for select using (is_membro());
create policy "modifica editor" on apparecchi for all using (is_editor()) with check (is_editor());

do $$ begin
    alter publication supabase_realtime add table apparecchi;
exception when duplicate_object then null;
end $$;
