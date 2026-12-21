-- 0042 : Achat automatique recherche par recherche (21 décembre 2026). Additive et idempotente.
--
-- Interrupteur « Achat auto » sur chaque recherche de Selio Bot : seules les recherches cochées déclenchent un achat
-- automatique, dès qu'une annonce y tombe (dans le budget du jour et le prix maximum par article de l'organisation).

alter table radar_searches add column if not exists auto_buy boolean not null default false;
