-- Aggiornamento 42: le voci delle chiusure invernali possono avere una data entro cui farle ogni anno
-- (contano giorno e mese); l'avviso arriva un mese prima.
-- Da eseguire una volta nell'editor SQL di Supabase. Si può rieseguire senza danni.
alter table tipologie add column if not exists entro date;
