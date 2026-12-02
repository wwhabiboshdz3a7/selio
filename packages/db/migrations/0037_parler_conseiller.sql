-- 0037 : « Parler à un conseiller » depuis l'assistant. Additive et idempotente.
--
-- Table GLOBALE (comme payment_settings) : lue par Selio Admin pour toutes les organisations, écrite par la route
-- du client (son organisation et son compte). La demande est toujours enregistrée, même si l'email à l'équipe
-- ne part pas (envoi d'emails non configuré) : rien n'est perdu.

create table if not exists advisor_requests (
  id text primary key default gen_random_uuid()::text,
  org_id text references organizations(id) on delete cascade,
  user_id text references users(id) on delete set null,
  message text not null check (char_length(message) between 1 and 2000),
  page text check (page is null or char_length(page) <= 200),
  notified boolean not null default false,
  created_at timestamptz not null default now(),
  handled_at timestamptz,
  handled_by text references users(id) on delete set null
);
create index if not exists idx_advisor_requests_created on advisor_requests(created_at desc);
create index if not exists idx_advisor_requests_user_created on advisor_requests(user_id, created_at desc);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'selio_app') then
    grant select, insert, update on advisor_requests to selio_app;
  end if;
end $$;
