-- Aggiornamento 20 – Contratti: più impianti, interventi all'anno e costo che cambia ogni anno.
-- Da eseguire una volta: SQL Editor → New query → incolla tutto → Run. Si può rieseguire.

-- Impianti del contratto (il vecchio sezione_id resta come primo impianto).
alter table contratti add column if not exists sezioni uuid[] not null default '{}';
update contratti set sezioni = array[sezione_id] where sezione_id is not null and coalesce(array_length(sezioni, 1), 0) = 0;

-- Numero di interventi previsti ogni anno (0 = non indicato).
alter table contratti add column if not exists interventi_anno int not null default 0;

-- Costi anno per anno, IVA esclusa: [{ "anno": 2024, "importo": 262, "nota": "" }]
-- e adeguamento annuo % (es. ISTAT) per gli anni senza importo.
alter table contratti add column if not exists costi_anni jsonb not null default '[]';
alter table contratti add column if not exists adeguamento_percentuale numeric not null default 0;
