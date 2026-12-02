-- 0038 : récap de la semaine (lundi matin : notification + e-mail). Additive et idempotente.
-- org_email_log accepte la sorte « weekly_recap » (une ligne par organisation et par semaine : jamais deux récaps).
alter table org_email_log drop constraint if exists org_email_log_kind_check;
alter table org_email_log add constraint org_email_log_kind_check check (kind in ('daily_digest','settings_alert','republish_planned','republish_done','weekly_recap'));
