-- 0040 : Selio Admin › Tests réels (13 décembre 2026). Additive et idempotente.
--
-- Une batterie de vérifications de bout en bout lancée d'un clic par l'opérateur technique, exécutée par le
-- worker sur la machine de production : infrastructure, IA, Studio, prix, photos, e-mails, paiement, Vinted
-- (compte de test de l'équipe), automatisations (essai à blanc).
--
--   real_test_runs  : une ligne par batterie (qui, quand, compte de test, options sans texte, bilan).
--                     Index unique partiel : UNE SEULE batterie en file ou en cours à la fois (verrou).
--   real_test_steps : une ligne par étape (nom, catégorie, état, durée, mesures, phrase courte).
--
-- Tables GLOBALES (comme supervision_checks et advisor_requests) : lues et écrites par le rôle applicatif pour
-- Selio Admin, sans RLS. Rien de secret : ni clé, ni texte de message, ni pseudo d'acheteur, ni texte de page
-- (les mesures sont des nombres et des noms de modèles, les messages des phrases écrites par Selio).

create table if not exists real_test_runs (
  id text primary key default gen_random_uuid()::text,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'interrupted')),
  org_id text references organizations(id) on delete set null,
  requested_by text references users(id) on delete set null,
  connection_id text references marketplace_connections(id) on delete set null,
  connection_label text check (connection_label is null or char_length(connection_label) <= 80),
  options jsonb not null default '{}'::jsonb,
  -- Scénario complet : état entre les deux phases (article de test, annonce publiée, arrêt après un signal).
  state jsonb not null default '{}'::jsonb,
  -- Reprise prévue (modification après le délai) : la batterie reste « en cours » jusque-là.
  resume_at timestamptz,
  summary jsonb,
  error text check (error is null or char_length(error) <= 300),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists idx_real_test_runs_created on real_test_runs(created_at desc);
create unique index if not exists uq_real_test_runs_active on real_test_runs((true)) where status in ('queued', 'running');

create table if not exists real_test_steps (
  id text primary key default gen_random_uuid()::text,
  run_id text not null references real_test_runs(id) on delete cascade,
  position integer not null check (position >= 0),
  key text not null check (char_length(key) between 1 and 60),
  category text not null check (category in ('infrastructure', 'ia', 'studio', 'prix', 'stockage', 'emails', 'paiement', 'vinted', 'automatisations', 'scenario')),
  name text not null check (char_length(name) between 1 and 120),
  status text not null default 'pending' check (status in ('pending', 'running', 'ok', 'warning', 'fail', 'skipped')),
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  metrics jsonb not null default '{}'::jsonb,
  message text check (message is null or char_length(message) <= 400),
  hint text check (hint is null or char_length(hint) <= 400),
  started_at timestamptz,
  finished_at timestamptz,
  unique (run_id, key)
);
create index if not exists idx_real_test_steps_run on real_test_steps(run_id, position);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'selio_app') then
    grant select, insert, update on real_test_runs to selio_app;
    grant select, insert, update on real_test_steps to selio_app;
  end if;
end $$;
