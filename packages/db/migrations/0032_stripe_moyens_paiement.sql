-- 0032 : Stripe et moyens de paiement réglables par l'équipe Selio. Additive et idempotente.
--
-- 1) subscriptions.stripe_customer_id existe depuis 0001 (colonne restée vide après le retrait de l'ancien
--    adaptateur) : elle reçoit de nouveau l'identifiant du client Stripe (cus_…). Rien à créer. La colonne
--    `provider` (texte, sans contrainte) accepte « stripe » comme « revolut ».
-- 2) payment_settings : table GLOBALE à une seule ligne (id = 'default'), écrite seulement par les routes
--    d'administration (opérateurs Selio) : moyens de paiement proposés sur la page de paiement Stripe
--    (carte, Link, PayPal, prélèvement SEPA). Sans ligne : carte seule.

create table if not exists payment_settings (
  id text primary key default 'default' check (id = 'default'),
  enabled_methods text[] not null default array['card']::text[]
    check (cardinality(enabled_methods) >= 1 and enabled_methods <@ array['card', 'link', 'paypal', 'sepa_debit']::text[]),
  updated_by text references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'selio_app') then
    grant select, insert, update on payment_settings to selio_app;
  end if;
end $$;
