-- 0027 : rythme ajusté automatiquement après un avertissement de Vinted (D66). Additive et idempotente.
--
-- « Que l'IA vérifie par elle-même » (Ibrahim, 28 novembre 2026) : quand Vinted montre un signal sur un compte
-- (CAPTCHA, avertissement, blocage, « trop de requêtes »), le compte se met en pause comme avant (rien n'est
-- retenté, reprise par le client). En plus, le signal est ENREGISTRÉ ici, et les délais de ce compte Vinted
-- (délai entre deux actions, entre deux messages, lecture de la messagerie, cadence des favoris) sont doublés
-- pendant 7 jours (×4 au plus), puis reviennent d'un cran tous les 7 jours sans signal. Le calcul est une
-- fonction pure (`pacingCalibration`, packages/domain/src/pacing.ts) relue à partir de cet historique.
--
-- pacing_signals : un signal par ligne (compte Vinted, raison, origine Cloud ou navigateur, date). Ajout
-- seulement : jamais modifié par le rôle applicatif ; supprimé avec le compte Vinted (cascade) ou l'organisation.
-- Aucune donnée personnelle ni texte de page : la raison est un code fermé.

create table if not exists pacing_signals (
  id text primary key default gen_random_uuid()::text,
  org_id text not null references organizations(id) on delete cascade,
  connection_id text not null references marketplace_connections(id) on delete cascade,
  reason text not null check (reason in ('captcha','warning','blocked','rate_limited')),
  source text not null check (source in ('cloud','browser')),
  signaled_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_pacing_signals_connection on pacing_signals(org_id, connection_id, signaled_at desc);

alter table pacing_signals enable row level security;
alter table pacing_signals force row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'selio_app') then
    drop policy if exists org_isolation on pacing_signals;
    create policy org_isolation on pacing_signals for all to selio_app using (org_id = app_current_org()) with check (org_id = app_current_org());
    grant select, insert on pacing_signals to selio_app;
  end if;
end $$;
