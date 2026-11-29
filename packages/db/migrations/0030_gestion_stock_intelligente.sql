-- 0030 : gestion de stock intelligente et e-mails de suivi (bêta). Additive et idempotente.
-- (Numéro 0030 : 0027 à 0029 sont pris par d’autres branches.)
--
-- 1) stock_events : journal de la gestion de stock intelligente — chaque décision (republier, baisser,
--    monter un prix), son statut (prévue, en attente, faite, écartée, échec, annulée), l'heure prévue et
--    la tâche (`jobs`) qui l'exécute. Clé d'idempotence unique par organisation : une décision par sorte,
--    par annonce et par jour. Réglages modifiés et passages y sont aussi notés. RLS org_isolation.
-- 2) org_email_log : e-mails de suivi envoyés (résumé du jour, alertes de réglage, planning des
--    republications) : un résumé par jour, une alerte par sujet et par 7 jours au plus. RLS org_isolation.

create table if not exists stock_events (
  id text primary key default gen_random_uuid()::text,
  org_id text not null references organizations(id) on delete cascade,
  item_id text references inventory_items(id) on delete set null,
  kind text not null check (kind in ('republish','price_drop','price_raise','settings','run')),
  status text not null check (status in ('planned','waiting','done','skipped','failed','cancelled')),
  title text not null,
  reason text not null default '',
  from_cents integer,
  to_cents integer,
  scheduled_for timestamptz,
  executed_at timestamptz,
  job_id text references jobs(id) on delete set null,
  dedupe_key text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_stock_events_dedupe on stock_events(org_id, dedupe_key) where dedupe_key is not null;
create index if not exists idx_stock_events_org_created on stock_events(org_id, created_at desc);
create index if not exists idx_stock_events_item on stock_events(org_id, item_id, kind, created_at desc) where item_id is not null;
create index if not exists idx_stock_events_open on stock_events(org_id, status) where status in ('planned','waiting');

create table if not exists org_email_log (
  id text primary key default gen_random_uuid()::text,
  org_id text not null references organizations(id) on delete cascade,
  kind text not null check (kind in ('daily_digest','settings_alert','republish_planned','republish_done')),
  topic text not null,
  period_key text not null,
  recipients integer not null default 0,
  sent_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, kind, topic, period_key)
);
create index if not exists idx_org_email_log_topic on org_email_log(org_id, kind, topic, sent_at desc);

alter table stock_events enable row level security;
alter table stock_events force row level security;
alter table org_email_log enable row level security;
alter table org_email_log force row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'selio_app') then
    drop policy if exists org_isolation on stock_events;
    create policy org_isolation on stock_events for all to selio_app using (org_id = app_current_org()) with check (org_id = app_current_org());
    grant select, insert, update, delete on stock_events to selio_app;
    drop policy if exists org_isolation on org_email_log;
    create policy org_isolation on org_email_log for all to selio_app using (org_id = app_current_org()) with check (org_id = app_current_org());
    grant select, insert, update, delete on org_email_log to selio_app;
  end if;
end $$;
