-- Aggiornamento 38: nelle letture automatiche del deposito pellet si salvano anche le temperature richieste
-- di stanze e piscina ({ "sala": 20, "cucina": 13, …, "piscina": 28 }), così il grafico del silo può
-- colorare di blu i periodi in cui tutta la casa era in antigelo (richieste fino alle soglie).
-- Da eseguire una volta nell'editor SQL di Supabase. Si può rieseguire senza danni.

alter table letture_deposito add column if not exists richieste jsonb not null default '{}';

-- Temperature richieste dai valori della caldaia (stanza_<k>_richiesta e piscina_richiesta).
create or replace function caldaia_richieste(valori jsonb) returns jsonb
language sql immutable set search_path = public as $$
    select coalesce(jsonb_object_agg(nome, valore), '{}') from (
        select substring(key from '^stanza_(.*)_richiesta$') as nome, value as valore
          from jsonb_each(coalesce(valori, '{}')) where key ~ '^stanza_.*_richiesta$' and jsonb_typeof(value) = 'number'
        union all
        select 'piscina', valori -> 'piscina_richiesta' where jsonb_typeof(valori -> 'piscina_richiesta') = 'number'
    ) r
$$;

-- Le letture automatiche prendono le richieste dall'ultima lettura della caldaia (appena salvata, stessa chiamata).
create or replace function letture_deposito_richieste() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if coalesce(new.richieste, '{}') = '{}' then
        select caldaia_richieste(valori) into new.richieste
          from caldaia_stato where id = 1 and momento between new.momento - interval '15 minutes' and new.momento + interval '15 minutes';
        new.richieste := coalesce(new.richieste, '{}');
    end if;
    return new;
end $$;
drop trigger if exists letture_deposito_richieste on letture_deposito;
create trigger letture_deposito_richieste before insert on letture_deposito
    for each row execute function letture_deposito_richieste();

-- Letture già salvate: le richieste dalla lettura della caldaia più vicina (entro 15 minuti).
update letture_deposito l
   set richieste = caldaia_richieste((
        select c.valori from caldaia_letture c
         where c.momento between l.momento - interval '15 minutes' and l.momento + interval '15 minutes'
         order by abs(extract(epoch from c.momento - l.momento)) limit 1))
 where l.richieste = '{}'
   and exists (select 1 from caldaia_letture c
                where c.momento between l.momento - interval '15 minutes' and l.momento + interval '15 minutes');
