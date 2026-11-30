-- 0034 : dépôt de photos de Studio (téléphone → PC). Additive et idempotente.
--
-- Une équipe (par exemple un photographe sur son téléphone et une personne au PC qui fait les annonces) dépose
-- des LOTS de photos dans l'organisation : un lot = les photos d'un article (12 au plus), réduites par le
-- téléphone puis envoyées dans le stockage de l'organisation (clés `org/<org>/studio-photo/…`). Le PC retrouve
-- les lots et prépare l'annonce avec Studio. Dépôt TEMPORAIRE : un lot est effacé (ligne et photos) 7 jours
-- après son dépôt (rétention du worker), qu'il ait servi ou non. RLS forcée, comme studio_preps.

create table if not exists studio_drops (
  id text primary key default gen_random_uuid()::text,
  org_id text not null references organizations(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  note text check (note is null or char_length(note) <= 500),
  photo_keys text[] not null check (cardinality(photo_keys) between 1 and 12),
  created_by text references users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by text references users(id) on delete set null
);
create index if not exists idx_studio_drops_org_created on studio_drops(org_id, created_at desc);
create index if not exists idx_studio_drops_expires on studio_drops(expires_at);

alter table studio_drops enable row level security;
alter table studio_drops force row level security;
drop policy if exists org_isolation on studio_drops;
create policy org_isolation on studio_drops for all to selio_app using (org_id = app_current_org()) with check (org_id = app_current_org());

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'selio_app') then
    grant select, insert, update, delete on studio_drops to selio_app;
  end if;
end $$;
