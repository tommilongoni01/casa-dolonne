-- Aggiornamento 49 – Pompa di calore, UTA e VMC dentro l'impianto Caldaia.
-- La caldaia ETA e il suo pannello gestiscono anche questi sistemi: un solo impianto è più semplice.
-- Cosa fa (tutto o niente: se qualcosa va storto non cambia nulla):
--  1. le operazioni dei tre impianti passano alla Caldaia, in coda; se il titolo non dice già di che sistema si tratta
--     si aggiunge (es. "Filtri" → "Filtri UTA"). Simbolo, prodotti, scadenze e storico restano;
--  2. lo storico interventi ("Manutenzioni") si unisce a quello della Caldaia: le tipologie prendono il nome del sistema
--     (es. "Controllo annuale UTA") e anche gli interventi senza tipologia;
--  3. contratti, contatti e guide collegati ai tre impianti diventano della Caldaia (senza doppioni);
--  4. i tre impianti, ormai vuoti, si tolgono.
-- Prima di eseguirlo: Impostazioni → Backup (per sicurezza). Poi SQL Editor → New query → incolla tutto → Run.
-- Si può rieseguire: se non trova più i tre impianti non fa nulla.

do $$
declare
    caldaia uuid;
    storico_caldaia uuid;
    s record;
    o record;
    sistema text;       -- nome da aggiungere ai titoli
    parole text;        -- espressione per capire se il titolo nomina già il sistema
    coda int;
    altri uuid[];
begin
    select id into caldaia from sezioni where icona = 'fiamma' order by ordine limit 1;
    if caldaia is null then raise exception 'Impianto Caldaia (simbolo fiamma) non trovato'; end if;
    select coalesce(array_agg(id), '{}') into altri from sezioni where icona in ('pdc', 'ventola', 'vento') and id <> caldaia;
    if cardinality(altri) = 0 then raise notice 'Niente da unire: pompa di calore, UTA e VMC sono già nella Caldaia.'; return; end if;

    select id into storico_caldaia from operazioni where sezione_id = caldaia and tipo = 'storico' order by ordine limit 1;

    for s in select id, icona, nome from sezioni where id = any(altri) order by ordine loop
        sistema := case s.icona when 'pdc' then 'pompa di calore' when 'ventola' then 'UTA' else 'VMC' end;
        parole := case s.icona when 'pdc' then '(pompa|pdc)' when 'ventola' then '\muta\M' else '\mvmc\M' end;

        for o in select * from operazioni where sezione_id = s.id order by ordine loop
            if o.tipo = 'storico' and storico_caldaia is not null then
                -- Storico: tipologie e interventi nello storico della Caldaia, col nome del sistema.
                update tipologie set nome = case when nome ~* parole then nome else trim(nome || ' ' || sistema) end,
                                     operazione_id = storico_caldaia,
                                     ordine = ordine + coalesce((select max(t.ordine) + 1 from tipologie t where t.operazione_id = storico_caldaia), 0)
                 where operazione_id = o.id;
                update interventi set titolo = case when tipologia_id is not null or titolo ~* parole then titolo else trim(titolo || ' ' || sistema) end,
                                      operazione_id = storico_caldaia
                 where operazione_id = o.id;
                update prodotti set operazione_id = storico_caldaia where operazione_id = o.id;
                delete from operazioni where id = o.id;
            else
                select coalesce(max(ordine) + 1, 0) into coda from operazioni where sezione_id = caldaia;
                update operazioni
                   set sezione_id = caldaia, ordine = coda,
                       titolo = case when o.tipo = 'storico' then 'Manutenzioni'
                                     when titolo ~* parole then titolo
                                     else trim(titolo || ' ' || sistema) end
                 where id = o.id;
                if o.tipo = 'storico' then storico_caldaia := o.id; end if;
            end if;
        end loop;
    end loop;

    -- Contratti e contatti (elenchi di impianti): i tre impianti diventano la Caldaia, senza doppioni.
    update contratti set sezioni = (select coalesce(array_agg(distinct x), '{}')
                                      from unnest(array_append(sezioni, caldaia)) x where x <> all(altri))
     where sezioni && altri;
    update contatti set sezioni = (select coalesce(array_agg(distinct x), '{}')
                                     from unnest(array_append(sezioni, caldaia)) x where x <> all(altri))
     where sezioni && altri;
    -- Guide (elenco in JSON).
    update documenti set sezioni = (select coalesce(jsonb_agg(distinct x), '[]')
                                      from jsonb_array_elements_text(sezioni || to_jsonb(caldaia::text)) x
                                     where x <> all(altri::text[]))
     where exists (select 1 from jsonb_array_elements_text(sezioni) x where x = any(altri::text[]));

    delete from sezioni where id = any(altri);
    raise notice 'Fatto: % impianti uniti nella Caldaia.', cardinality(altri);
end $$;
