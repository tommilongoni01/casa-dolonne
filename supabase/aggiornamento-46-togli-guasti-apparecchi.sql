-- Aggiornamento 46: toglie le tabelle dei guasti e della carta d'identità degli impianti
-- (aggiornamenti 43 e 44, funzioni tolte dall'app). Serve solo se 43 o 44 sono stati eseguiti;
-- altrimenti non fa nulla. Si può rieseguire.

drop policy if exists "foto guasti familiari" on storage.objects;
drop table if exists guasti;
drop table if exists apparecchi;
