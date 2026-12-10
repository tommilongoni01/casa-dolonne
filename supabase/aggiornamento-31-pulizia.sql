-- Aggiornamento 31 – Pulizia: porta nel formato attuale gli ultimi dati salvati in quello vecchio,
-- poi toglie le tabelle e le colonne che l'app non usa più.
-- PRIMA fai un backup dall'app (Impostazioni → Backup).
-- Da eseguire una volta: SQL Editor → New query → incolla tutto → Run. Si può rieseguire.

-- 1. Contratti con il costo totale del formato vecchio → una voce "Canone" annua (IVA esclusa),
--    con lo stesso importo che l'app mostrava già (costo diviso per gli anni di durata).
do $$ begin
    update contratti set voci = jsonb_build_array(jsonb_build_object(
        'nome', 'Canone',
        'importo', round(costo / greatest(1, (case
            when coalesce(durata_valore, 0) > 0 then durata_valore * (case when durata_unita = 'mesi' then 1 else 12 end)
            when inizio is not null and scadenza is not null then greatest(1, round((scadenza - inizio) / 30.44))
            else 12 end) / 12.0), 2),
        'iva', coalesce(iva_percentuale, 0)))
    where jsonb_array_length(voci) = 0 and coalesce(costo, 0) > 0;
    update contratti set voci = jsonb_build_array(jsonb_build_object('nome', 'Canone', 'importo', costo_annuo, 'iva', 0))
    where jsonb_array_length(voci) = 0 and coalesce(costo_annuo, 0) > 0;
    -- Impianti: i contratti più vecchi ne avevano uno solo.
    update contratti set sezioni = array[sezione_id] where sezione_id is not null and coalesce(array_length(sezioni, 1), 0) = 0;
exception when undefined_column then null; end $$;

-- 2. Guide: due sole categorie (manuale, scheda) e impianti nell'elenco "sezioni".
update documenti set categoria = case when categoria in ('scheda', 'schede') then 'scheda' else 'manuale' end
where categoria not in ('manuale', 'scheda');
alter table documenti alter column categoria set default 'manuale';
do $$ begin
    update documenti set sezioni = jsonb_build_array(sezione_id::text) where sezione_id is not null and sezioni = '[]'::jsonb;
exception when undefined_column then null; end $$;

-- 3. Letture del deposito: lo stato delle stanze va nella colonna "stanze".
--    Le letture vecchie avevano lo stato per piano: P0 = Sala, P1 = Studio, Ragazzi e Matrimoniale,
--    Spa = Spa, P-1 = Ospiti; "standby" = antigelo. La piscina allora non si segnava (spenta).
alter table letture_deposito add column if not exists stanze jsonb not null default '{}';
do $$ begin
    update letture_deposito set stanze = case
        when piani ? 'stanze' then piani -> 'stanze'
        when piani = '{}'::jsonb then '{}'::jsonb
        else jsonb_build_object(
            'piscina', 'off',
            'sala',         case piani ->> 'P0'  when 'on' then 'on' when 'standby' then 'antigelo' else 'off' end,
            'studio',       case piani ->> 'P1'  when 'on' then 'on' when 'standby' then 'antigelo' else 'off' end,
            'ragazzi',      case piani ->> 'P1'  when 'on' then 'on' when 'standby' then 'antigelo' else 'off' end,
            'matrimoniale', case piani ->> 'P1'  when 'on' then 'on' when 'standby' then 'antigelo' else 'off' end,
            'spa',          case piani ->> 'Spa' when 'on' then 'on' when 'standby' then 'antigelo' else 'off' end,
            'ospiti',       case piani ->> 'P-1' when 'on' then 'on' when 'standby' then 'antigelo' else 'off' end)
        end
    where stanze = '{}'::jsonb;
    alter table letture_deposito drop column piani;
exception when undefined_column then null; end $$;

-- 4. Prodotti: fornitori nell'elenco "fornitori"; collegamento all'operazione sul prodotto.
do $$ begin
    update prodotti set fornitori = jsonb_build_array(jsonb_build_object('nome', trim(fornitore), 'link', fornitore_link))
    where fornitori = '[]'::jsonb and trim(fornitore) <> '';
    update prodotti p set operazione_id = o.id from operazioni o where p.operazione_id is null and o.prodotto_id = p.id;
exception when undefined_column then null; end $$;

-- 5. Via tabelle e colonne non più usate.
alter table operazioni drop column if exists guida_id, drop column if exists prodotto_id;
drop table if exists guide;              -- manuali scritti nell'app (ora le guide sono PDF)
drop table if exists carichi_pellet;     -- i carichi sono acquisti del prodotto Pellet nel magazzino
alter table documenti drop column if exists sezione_id, drop column if exists operazioni;
alter table contratti drop column if exists sezione_id, drop column if exists fornitore_id, drop column if exists costo_annuo,
                      drop column if exists costi_anni, drop column if exists costo, drop column if exists iva_percentuale;
alter table prodotti drop column if exists fornitore, drop column if exists fornitore_link;

-- Controllo: tutti i contratti con un costo hanno le voci, tutte le letture hanno le stanze.
select
    (select count(*) from contratti where jsonb_array_length(voci) = 0) as contratti_senza_voci,
    (select count(*) from letture_deposito where stanze = '{}'::jsonb) as letture_senza_stanze,
    (select count(*) from documenti where categoria not in ('manuale', 'scheda')) as guide_categoria_vecchia;
