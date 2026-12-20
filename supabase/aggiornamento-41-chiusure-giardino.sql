-- Aggiornamento 41: nel Giardino una nuova operazione "Chiusure invernali", dopo le Manutenzioni,
-- con due voci da spuntare una volta l'anno (avviso un mese prima): svuotamento dell'impianto di irrigazione
-- e chiusura del rubinetto del giardino.
-- Da eseguire una volta nell'editor SQL di Supabase. Si può rieseguire senza danni.

do $$
declare
    giardino uuid;
    chiusure uuid;
    dopo int;
begin
    select id into giardino from sezioni where nome ilike '%giardin%' order by ordine limit 1;
    if giardino is null then
        raise notice 'Sezione Giardino non trovata: niente da fare.';
        return;
    end if;

    select id into chiusure from operazioni where sezione_id = giardino and tipo = 'chiusure' limit 1;
    if chiusure is null then
        -- Subito dopo le Manutenzioni: le operazioni che vengono dopo scalano di uno.
        select coalesce((select ordine from operazioni where sezione_id = giardino and tipo = 'storico' order by ordine limit 1),
                        (select max(ordine) from operazioni where sezione_id = giardino), -1) + 1 into dopo;
        update operazioni set ordine = ordine + 1 where sezione_id = giardino and ordine >= dopo;
        insert into operazioni (sezione_id, titolo, tipo, ordine, icona, descrizione, passaggi)
        values (giardino, 'Chiusure invernali', 'chiusure', dopo, 'neve',
                'Da fare ogni anno prima del gelo: spunta ogni voce quando è fatta.', '{}')
        returning id into chiusure;
    end if;

    if not exists (select 1 from tipologie where operazione_id = chiusure and nome = 'Svuotamento impianto irrigazione') then
        insert into tipologie (operazione_id, nome, mesi_avviso, ordine) values (chiusure, 'Svuotamento impianto irrigazione', 12, 0);
    end if;
    if not exists (select 1 from tipologie where operazione_id = chiusure and nome = 'Chiusura rubinetto giardino') then
        insert into tipologie (operazione_id, nome, mesi_avviso, ordine) values (chiusure, 'Chiusura rubinetto giardino', 12, 1);
    end if;
end $$;
