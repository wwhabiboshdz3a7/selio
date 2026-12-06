-- 0039 : un enregistrement ne peut désigner qu'un compte (marketplace_connections) de SA propre organisation.
-- Additive et idempotente.
--
-- Pourquoi : les clés étrangères `connection_id … references marketplace_connections(id)` vérifient que le compte
-- existe, pas qu'il appartient à la même organisation (le contrôle d'une clé étrangère ignore la RLS). Une
-- organisation qui connaîtrait l'identifiant (UUID aléatoire) d'un compte d'une autre organisation aurait pu y
-- rattacher un article, une conversation ou une commande. Rien n'était lisible au travers (la RLS des comptes
-- reste forcée), mais le lien lui-même franchissait la frontière entre organisations. Désormais la base le refuse
-- (code 23503, même erreur qu'une référence inexistante), quel que soit le chemin d'écriture (API, extension,
-- import, worker).
--
-- La fonction est SECURITY DEFINER : elle doit voir le compte désigné même quand la RLS le cache, pour comparer
-- son organisation à celle de la ligne écrite. Elle ne renvoie rien d'autre qu'un refus.

create or replace function app_check_connection_same_org()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_connection text := to_jsonb(new) ->> tg_argv[0];
  v_owner text;
begin
  if v_connection is null then
    return new;
  end if;
  select c.org_id into v_owner from marketplace_connections c where c.id = v_connection;
  if v_owner is null or v_owner is distinct from new.org_id then
    raise exception 'Compte inconnu pour cette organisation' using errcode = '23503';
  end if;
  return new;
end
$$;
revoke all on function app_check_connection_same_org() from public;

drop trigger if exists trg_same_org_connection on inventory_items;
create trigger trg_same_org_connection before insert or update of connection_id on inventory_items
  for each row execute function app_check_connection_same_org('connection_id');

drop trigger if exists trg_same_org_connection on conversations;
create trigger trg_same_org_connection before insert or update of connection_id on conversations
  for each row execute function app_check_connection_same_org('connection_id');

drop trigger if exists trg_same_org_connection on orders;
create trigger trg_same_org_connection before insert or update of connection_id on orders
  for each row execute function app_check_connection_same_org('connection_id');

drop trigger if exists trg_same_org_connection on purchase_requests;
create trigger trg_same_org_connection before insert or update of connection_id on purchase_requests
  for each row execute function app_check_connection_same_org('connection_id');

drop trigger if exists trg_same_org_connection on cloud_accounts;
create trigger trg_same_org_connection before insert or update of connection_id on cloud_accounts
  for each row execute function app_check_connection_same_org('connection_id');

drop trigger if exists trg_same_org_connection on radar_searches;
create trigger trg_same_org_connection before insert or update of connection_id on radar_searches
  for each row execute function app_check_connection_same_org('connection_id');

drop trigger if exists trg_same_org_connection on radar_reads;
create trigger trg_same_org_connection before insert or update of connection_id on radar_reads
  for each row execute function app_check_connection_same_org('connection_id');

drop trigger if exists trg_same_org_connection on extension_autos;
create trigger trg_same_org_connection before insert or update of connection_id on extension_autos
  for each row execute function app_check_connection_same_org('connection_id');

drop trigger if exists trg_same_org_connection on cloud_actions;
create trigger trg_same_org_connection before insert or update of connection_id on cloud_actions
  for each row execute function app_check_connection_same_org('connection_id');

drop trigger if exists trg_same_org_connection on pacing_signals;
create trigger trg_same_org_connection before insert or update of connection_id on pacing_signals
  for each row execute function app_check_connection_same_org('connection_id');

drop trigger if exists trg_same_org_connection on item_listings;
create trigger trg_same_org_connection before insert or update of connection_id on item_listings
  for each row execute function app_check_connection_same_org('connection_id');

drop trigger if exists trg_same_org_connection on extension_transfers;
create trigger trg_same_org_connection before insert or update of source_connection_id on extension_transfers
  for each row execute function app_check_connection_same_org('source_connection_id');
