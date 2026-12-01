-- Interrupteur « bot actif / je réponds moi-même » par conversation (1er décembre 2026) : en pause, aucune réponse,
-- relance ni négociation automatique n'est envoyée dans cette conversation (le vendeur répond lui-même).
alter table conversations add column if not exists bot_paused boolean not null default false;
