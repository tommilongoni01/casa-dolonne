-- Aggiornamento 29 – Prezzo dell'energia (quota per consumi, 0,179295 €/kWh) in tutte le bollette già salvate
-- che non lo hanno ancora. Da eseguire una volta, dopo il 27: SQL Editor → New query → incolla tutto → Run.
update bollette set prezzo_kwh = 0.179295
where coalesce(tipo, 'bimestre') <> 'altro' and prezzo_kwh is null;

select count(*) as bollette_con_prezzo from bollette where prezzo_kwh is not null;
