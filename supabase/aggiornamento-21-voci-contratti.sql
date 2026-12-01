-- Aggiornamento 21 – Contratti con più voci di costo.
-- Ogni contratto ha una o più voci (es. Manutenzione annuale, Gestione SIM) con il proprio costo annuo e IVA,
-- e le variazioni negli anni (da un certo anno una voce costa un importo diverso).
-- I contratti già salvati si leggono ancora come prima (una sola voce) finché non li modifichi.
-- Da eseguire una volta DOPO l'aggiornamento 20: SQL Editor → New query → incolla tutto → Run. Si può rieseguire.

-- [{ "nome": "Manutenzione annuale", "importo": 262, "iva": 10 }]
alter table contratti add column if not exists voci jsonb not null default '[]';
-- [{ "anno": 2024, "voce": 0, "importo": 262, "nota": "aumento" }]
alter table contratti add column if not exists variazioni jsonb not null default '[]';
