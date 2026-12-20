-- 0041 : Transposer vers un compte choisi (20 décembre 2026). Additive et idempotente.
--
-- Au clic sur « Transposer », le vendeur choisit le compte Vinted de destination (ex. « Laura », « Thomas »).
-- Sur la page « Vendre », l'extension ne propose l'article que si le compte connecté est ce compte-là.

alter table extension_transfers add column if not exists target_connection_id text references marketplace_connections(id) on delete set null;
