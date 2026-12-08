-- Aggiornamento 27 – Fotovoltaico giorno per giorno (consumo, rete, batteria dai report mensili di FusionSolar)
-- e prezzo dell'energia nelle bollette (quota per consumi in €/kWh), usato per il risparmio del fotovoltaico.
-- Da eseguire una volta, dopo il 25: SQL Editor → New query → incolla tutto → Run. Si può rieseguire.

alter table fotovoltaico_giorni add column if not exists autoconsumo numeric;
alter table fotovoltaico_giorni add column if not exists immessa numeric;
alter table fotovoltaico_giorni add column if not exists prelevata numeric;
alter table fotovoltaico_giorni add column if not exists consumo numeric;
alter table fotovoltaico_giorni add column if not exists carica numeric;
alter table fotovoltaico_giorni add column if not exists scarica numeric;
alter table fotovoltaico_giorni add column if not exists picco_kw numeric;

-- "Scontrino dell'energia → Quota per consumi → Prezzo medio" della bolletta (es. 0,179295 €/kWh, senza accise e IVA).
alter table bollette add column if not exists prezzo_kwh numeric;
