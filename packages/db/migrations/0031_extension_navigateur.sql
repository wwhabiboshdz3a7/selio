-- 0031 : automatisation complète par l'extension, liée à UN navigateur. Additive et idempotente.
--
-- L'interrupteur « Automatisation complète dans ce navigateur » est activé pour le navigateur qui l'a
-- demandé (identifiant tiré au hasard par l'extension, gardé dans son stockage local). Le serveur ne remet
-- les lectures et les envois qu'à ce navigateur : un autre Chrome relié à la même organisation (autre poste,
-- autre compte Vinted connecté) ne lit jamais la messagerie de ce compte. Un interrupteur activé avant cette
-- migration (sans navigateur) est coupé : il se réactive depuis les options de l'extension.

alter table extension_autos add column if not exists device_id text;
update extension_autos set enabled = false where enabled and device_id is null;
