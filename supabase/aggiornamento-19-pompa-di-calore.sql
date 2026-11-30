-- Aggiornamento 19 – Nuovo impianto: Pompa di calore (PDC), subito dopo la Caldaia,
-- con l'operazione Manutenzioni (tipologie Principale ogni 12 mesi e Cliente senza avviso).
-- Da eseguire una volta: SQL Editor → New query → incolla tutto → Run. Si può rieseguire senza creare doppioni.
do $$
declare
    posizione int;
    nuova_sezione uuid;
    nuova_operazione uuid;
begin
    if exists (select 1 from sezioni where icona = 'pdc' or nome ilike 'pompa di calore%' or nome = 'PDC') then return; end if;
    -- Subito dopo la Caldaia: gli impianti che seguono scalano di un posto.
    select coalesce((select ordine + 1 from sezioni where icona = 'fiamma' order by ordine limit 1), (select coalesce(max(ordine), -1) + 1 from sezioni))
      into posizione;
    update sezioni set ordine = ordine + 1 where ordine >= posizione;
    insert into sezioni (nome, icona, ordine) values ('Pompa di calore', 'pdc', posizione) returning id into nuova_sezione;
    insert into operazioni (sezione_id, titolo, tipo, ordine, passaggi, descrizione)
    values (nuova_sezione, 'Manutenzioni', 'storico', 0,
            array['Tieni libera da foglie, neve e ghiaccio la griglia dell''unità esterna.',
                  'Controlla sul pannello che non ci siano allarmi e che la pressione dell''impianto sia nella norma.',
                  'Fai fare dal tecnico il controllo annuale (gas refrigerante, scambiatori, scarico della condensa).',
                  'Registra gli interventi e conserva il libretto d''impianto tra i documenti.'],
            'Manutenzione della pompa di calore (PDC): pulizia dell''unità esterna e dei filtri, controllo del circuito e verifica periodica del tecnico.')
    returning id into nuova_operazione;
    insert into tipologie (operazione_id, nome, mesi_avviso, ordine)
    values (nuova_operazione, 'Principale', 12, 0), (nuova_operazione, 'Cliente', 0, 1);
end $$;
