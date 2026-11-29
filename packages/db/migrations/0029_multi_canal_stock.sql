-- 0029 : multi-canal et synchronisation du stock (D67). Additive et idempotente.
--
-- « Catégoriser les comptes par plateforme (Leboncoin, Vinted, Etsy…) et, dès qu'un article est vendu sur une
-- plateforme, le retirer des autres — comme une location réservée sur Abritel dont les dates se bloquent sur le
-- site perso » (retour d'Ibrahim).
--
-- 1) marketplace_connections : nouveaux fournisseurs « etsy » (API officielle, si configurée) et les canaux
--    manuels « leboncoin », « vestiaire » (Vestiaire Collective), « ebay ».
-- 2) item_listings : annonces d'un article sur chaque plateforme (compte, canal, référence, lien, état) et
--    l'avancement de leur retrait quand l'article est vendu ailleurs. RLS org_isolation.
-- 3) stock_sync_events : une ligne par vente synchronisée (idempotence par dedupe_key). RLS org_isolation.
-- 4) cloud_actions.kind : action lourde « hide_listing » (masquer une annonce Vinted vendue ailleurs).
-- 5) Reprise : chaque article déjà relié à un compte (connection_id) avec une annonce en ligne ou vendue reçoit
--    sa ligne item_listings.

alter table marketplace_connections drop constraint if exists marketplace_connections_provider_check;
alter table marketplace_connections add constraint marketplace_connections_provider_check
  check (provider in ('vinted', 'demo', 'vinted_pro', 'etsy', 'leboncoin', 'vestiaire', 'ebay'));

create table if not exists item_listings (
  id text primary key default gen_random_uuid()::text,
  org_id text not null references organizations(id) on delete cascade,
  item_id text not null references inventory_items(id) on delete cascade,
  connection_id text references marketplace_connections(id) on delete set null,
  channel text not null check (channel in ('vinted', 'leboncoin', 'etsy', 'vestiaire', 'ebay')),
  external_ref text check (external_ref is null or length(external_ref) <= 120),
  url text check (url is null or (length(url) <= 500 and url ~* '^https://')),
  status text not null default 'active' check (status in ('active', 'sold', 'removed', 'pending_removal')),
  removal_mode text check (removal_mode is null or removal_mode in ('cloud', 'api', 'manual')),
  removal_state text check (removal_state is null or removal_state in ('waiting', 'queued', 'manual', 'failed', 'done')),
  removal_reason text check (removal_reason is null or length(removal_reason) <= 40),
  removal_job_id text references jobs(id) on delete set null,
  sync_event_id text,
  removal_requested_at timestamptz,
  removed_at timestamptz,
  sold_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Une annonce par compte et par article ; sans compte, une par plateforme et par article.
create unique index if not exists uq_item_listings_connection on item_listings(org_id, item_id, connection_id) where connection_id is not null;
create unique index if not exists uq_item_listings_channel on item_listings(org_id, item_id, channel) where connection_id is null;
create index if not exists idx_item_listings_item on item_listings(org_id, item_id);
create index if not exists idx_item_listings_pending on item_listings(org_id, removal_state) where status = 'pending_removal';

create table if not exists stock_sync_events (
  id text primary key default gen_random_uuid()::text,
  org_id text not null references organizations(id) on delete cascade,
  item_id text not null references inventory_items(id) on delete cascade,
  source text not null check (source in ('order', 'extension', 'manual', 'item_status')),
  sold_channel text check (sold_channel is null or sold_channel in ('vinted', 'leboncoin', 'etsy', 'vestiaire', 'ebay')),
  sold_listing_id text,
  removals jsonb not null default '{"cloud":0,"api":0,"manual":0}'::jsonb,
  dedupe_key text not null check (length(dedupe_key) between 1 and 200),
  -- Prévenu par email des annonces à retirer à la main (worker, une seule fois).
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, dedupe_key)
);
create index if not exists idx_stock_sync_events_org on stock_sync_events(org_id, created_at desc);

alter table item_listings enable row level security;
alter table item_listings force row level security;
alter table stock_sync_events enable row level security;
alter table stock_sync_events force row level security;

do $$
declare c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    where rel.relname = 'cloud_actions' and con.contype = 'c' and pg_get_constraintdef(con.oid) ilike '%kind%' and pg_get_constraintdef(con.oid) not ilike '%hide_listing%'
  loop
    execute format('alter table cloud_actions drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conname = 'cloud_actions_kind_check') then
    alter table cloud_actions add constraint cloud_actions_kind_check check (kind in ('reply','follow_up','republish','bulk_edit','sync_inbox','hide_listing'));
  end if;
  if exists (select 1 from pg_roles where rolname = 'selio_app') then
    drop policy if exists org_isolation on item_listings;
    create policy org_isolation on item_listings for all to selio_app using (org_id = app_current_org()) with check (org_id = app_current_org());
    grant select, insert, update, delete on item_listings to selio_app;
    drop policy if exists org_isolation on stock_sync_events;
    create policy org_isolation on stock_sync_events for all to selio_app using (org_id = app_current_org()) with check (org_id = app_current_org());
    grant select, insert, update, delete on stock_sync_events to selio_app;
  end if;
end $$;

-- Reprise des annonces existantes (un seul compte par article jusqu'ici).
insert into item_listings (org_id, item_id, connection_id, channel, external_ref, url, status, sold_at, created_at)
select i.org_id, i.id, i.connection_id,
  case c.provider when 'etsy' then 'etsy' when 'leboncoin' then 'leboncoin' when 'vestiaire' then 'vestiaire' when 'ebay' then 'ebay' else 'vinted' end,
  i.external_ref,
  case when i.external_url ~* '^https://' and length(i.external_url) <= 500 then i.external_url end,
  case when i.status = 'sold' then 'sold' else 'active' end,
  case when i.status = 'sold' then i.sold_at end,
  coalesce(i.listed_at, i.created_at)
from inventory_items i
join marketplace_connections c on c.id = i.connection_id and c.org_id = i.org_id
where i.status in ('listed', 'reserved', 'sold')
on conflict do nothing;
