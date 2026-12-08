-- Aggiornamento 30 – Guide associate a più impianti, oppure "Generale" (valgono per tutti gli impianti).
-- Da eseguire una volta: SQL Editor → New query → incolla tutto → Run. Si può rieseguire.

alter table documenti add column if not exists sezioni jsonb not null default '[]';
alter table documenti add column if not exists generale boolean not null default false;

-- Le guide di prima avevano un solo impianto: diventa il primo (e unico) dell'elenco.
update documenti set sezioni = jsonb_build_array(sezione_id::text)
where sezione_id is not null and sezioni = '[]'::jsonb;

-- Eliminando un impianto la guida resta (può valere anche per altri impianti): l'impianto si toglie e basta.
do $$ begin
    alter table documenti drop constraint if exists documenti_sezione_id_fkey;
    alter table documenti add constraint documenti_sezione_id_fkey foreign key (sezione_id) references sezioni(id) on delete set null;
exception when others then null; end $$;
