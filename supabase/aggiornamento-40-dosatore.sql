-- Aggiornamento 40: i due filtri prendono il nome dei contatori (sanitaria e giardino) e il dosatore
-- ha la sua capienza (kg quando è pieno, per stimare livello e consumo dalle cariche).
-- Da eseguire una volta nell'editor SQL di Supabase. Si può rieseguire senza danni.

alter table tipologie add column if not exists capienza numeric;

update tipologie set nome = 'Filtro H2O sanitaria' where nome = 'Filtro ingresso acqua 1';
update tipologie set nome = 'Filtro H2O giardino' where nome = 'Filtro ingresso acqua 2';
update tipologie set capienza = 1.5 where tipo = 'dosatore' and capienza is null;
