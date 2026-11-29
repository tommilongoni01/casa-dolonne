-- Aggiornamento 18 – Guide in PDF.
-- Ogni impianto ha ora Operazioni, Documenti (contratti e guide) e Contatti. Le guide sono file PDF con
-- categoria, data o versione, nota e operazioni collegate; le guide scritte nell'app vengono eliminate.
-- Da eseguire una volta: SQL Editor → New query → incolla tutto → Run. Si può rieseguire.

-- Nuovi campi delle guide (tabella documenti).
alter table documenti add column if not exists categoria text not null default 'schede';
alter table documenti add column if not exists versione text not null default '';
alter table documenti add column if not exists note text not null default '';
alter table documenti add column if not exists operazioni uuid[] not null default '{}';

-- I documenti del fornitore già caricati diventano guide nella categoria "Schede tecniche" (valore predefinito).
update documenti set categoria = 'schede' where categoria is null or categoria = '';

-- Le guide scritte nell'app non servono più: le operazioni non vi puntano più e vengono eliminate.
update operazioni set guida_id = null where guida_id is not null;
delete from guide;
