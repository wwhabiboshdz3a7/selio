-- 0028 : transferts d'article entre deux comptes Vinted, préparés par l'extension 0.3.0. Additive et idempotente.
--
-- Sur la page d'une annonce, « Transférer vers un autre compte » enregistre ici le titre, la description, le prix,
-- la marque, la taille, l'état et les adresses des photos (aucune photo n'est copiée). Connecté ensuite à un autre
-- compte Vinted, la page « Vendre » propose de pré-remplir le formulaire ; la personne publie elle-même.
-- RLS org_isolation, comme les autres tables de l'organisation.

create table if not exists extension_transfers (
  id text primary key default gen_random_uuid()::text,
  org_id text not null references organizations(id) on delete cascade,
  created_by text,
  source_connection_id text references marketplace_connections(id) on delete set null,
  source_member_id text,
  target_member_id text,
  external_ref text,
  url text not null,
  title text not null,
  description text not null default '',
  price_cents integer,
  brand text,
  size text,
  condition text,
  photo_urls jsonb not null default '[]'::jsonb,
  status text not null default 'pending' check (status in ('pending','done','cancelled')),
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_extension_transfers_pending on extension_transfers(org_id, created_at desc) where status = 'pending';

alter table extension_transfers enable row level security;
alter table extension_transfers force row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'selio_app') then
    drop policy if exists org_isolation on extension_transfers;
    create policy org_isolation on extension_transfers for all to selio_app using (org_id = app_current_org()) with check (org_id = app_current_org());
    grant select, insert, update, delete on extension_transfers to selio_app;
  end if;
end $$;
