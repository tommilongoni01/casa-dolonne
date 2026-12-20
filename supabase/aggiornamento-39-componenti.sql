-- Aggiornamento 39: Impianto idraulico — l'operazione "Filtri" diventa "Componenti": due filtri da pulire
-- e il dosatore di polifosfati da caricare con un prodotto del magazzino; operazioni nell'ordine Acqua, Componenti, Manutenzioni.
-- Da eseguire una volta nell'editor SQL di Supabase. Si può rieseguire senza danni.

-- Tipo del componente ("filtro" o "dosatore") e prodotto con cui si carica il dosatore.
alter table tipologie add column if not exists tipo text not null default 'filtro';
alter table tipologie add column if not exists prodotto_id uuid references prodotti(id) on delete set null;

do $$
declare
    componenti uuid;
    idraulico uuid;
begin
    select id, sezione_id into componenti, idraulico from operazioni where tipo = 'filtri' order by ordine limit 1;
    if componenti is null then
        raise notice 'Operazione Filtri non trovata: esegui prima l''aggiornamento 37.';
        return;
    end if;

    update operazioni set titolo = 'Componenti' where id = componenti and titolo = 'Filtri';
    update tipologie set tipo = 'dosatore' where operazione_id = componenti and nome ilike '%dosatore%';

    -- Ordine: Acqua, Componenti, Manutenzioni, poi le altre come erano.
    update operazioni o set ordine = n.nuovo
      from (select id, row_number() over (order by case tipo when 'acqua' then 0 when 'filtri' then 1 when 'storico' then 2 else 3 end, ordine) - 1 as nuovo
              from operazioni where sezione_id = idraulico) n
     where o.id = n.id;
end $$;
