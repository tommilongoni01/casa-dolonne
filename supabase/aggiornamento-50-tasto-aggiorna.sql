-- Aggiornamento 50 – Tasto "Aggiorna" dell'app: rilegge subito tutti gli impianti quando lo si preme.
-- La scheda ESP32 dello chalet non è raggiungibile da internet (nessuna porta aperta): ogni 20 secondi è lei a
-- chiedere qui se c'è una richiesta nuova (letture_richiesta) e in quel caso rilegge caldaia, luci e pompa di calore.
-- Il fotovoltaico invece si rilegge da qui (FusionSolar Kiosk, come la lettura automatica ogni 15 minuti).
-- Da eseguire una volta: SQL Editor → New query → incolla tutto → Run. Si può rieseguire.

-- Ultima richiesta (una sola riga). Nessuna regola di accesso: la usano solo le due funzioni qui sotto.
create table if not exists letture_richieste (
    id int primary key default 1 check (id = 1),
    richiesta timestamptz,
    email text not null default '',
    fotovoltaico timestamptz
);
insert into letture_richieste (id) values (1) on conflict (id) do nothing;
alter table letture_richieste enable row level security;

-- Dall'app (solo i familiari). fase 1 = tasto premuto: richiesta per la scheda (al massimo una ogni 20 secondi) e
-- nuova lettura del fotovoltaico (al massimo una al minuto). fase 2 = qualche secondo dopo: se la risposta di
-- FusionSolar è arrivata la si salva subito, senza aspettare la lettura automatica successiva.
create or replace function letture_aggiorna(fase int default 1) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
    r letture_richieste;
    pronta boolean;
begin
    if not is_membro() then raise exception 'Non autorizzato'; end if;
    insert into letture_richieste (id) values (1) on conflict (id) do nothing;
    select * into r from letture_richieste where id = 1 for update;
    if fase = 1 then
        if r.richiesta is null or r.richiesta < now() - interval '20 seconds' then
            update letture_richieste set richiesta = now(), email = email_corrente() where id = 1;
        end if;
        if r.fotovoltaico is null or r.fotovoltaico < now() - interval '1 minute' then
            update letture_richieste set fotovoltaico = now() where id = 1;
            begin
                perform fotovoltaico_aggiorna();
            exception when others then null;   -- il fotovoltaico non deve bloccare la richiesta alla scheda
            end;
        end if;
    else
        select h.created > coalesce(s.aggiornato, '-infinity'::timestamptz) into pronta
          from fotovoltaico_stato s join net._http_response h on h.id = s.richiesta where s.id = 1;
        if coalesce(pronta, false) then
            begin
                perform fotovoltaico_aggiorna();
            exception when others then null;
            end;
        end if;
    end if;
    return jsonb_build_object('richiesta', (select richiesta from letture_richieste where id = 1));
end $$;
revoke all on function letture_aggiorna(int) from public, anon;
grant execute on function letture_aggiorna(int) to authenticated;

-- Dalla scheda ESP32 (con la chiave segreta del raccoglitore): momento dell'ultima richiesta, in millisecondi.
-- La scheda rilegge tutto quando il valore cambia.
create or replace function letture_richiesta(chiave text) returns text
language plpgsql stable security definer set search_path = public as $$
begin
    if not caldaia_chiave_valida(chiave) then raise exception 'Chiave non valida'; end if;
    return coalesce((select (extract(epoch from richiesta) * 1000)::bigint::text from letture_richieste where id = 1), '');
end $$;
revoke all on function letture_richiesta(text) from public;
grant execute on function letture_richiesta(text) to anon, authenticated;
