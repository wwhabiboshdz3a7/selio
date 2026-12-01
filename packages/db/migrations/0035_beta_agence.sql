-- Bêta en offre Agence (décision d'Ibrahim du 1er décembre 2026 : les bêta-testeurs essaient tout).
-- 1) L'offre « bêta » donne désormais Agence.
-- 2) Les accès bêta en cours passent en Agence, avec les limites d'Agence (quotasForPlan("agence") au 1er décembre 2026).
update commercial_offers set plans = array['agence']::text[], updated_at = now() where kind = 'beta';

update beta_accesses set plan = 'agence', updated_at = now() where ended_at is null and plan <> 'agence';

update subscriptions s
   set plan = 'agence',
       quotas = '{"items":20000,"aiRequestsPerMonth":5000,"automationActionsPerDay":2000,"connections":10,"members":10,"studioListingsPerMonth":60,"wornPhotosPerMonth":30,"trackFiltersFollowed":25,"trackScansPerMonth":50,"trackPhotoSearchesPerMonth":150,"trackHistoryMonths":12,"cloudIncluded":true,"followUp24h":"auto"}'::jsonb,
       updated_at = now()
  from beta_accesses b
 where b.org_id = s.org_id
   and b.ended_at is null
   and s.status = 'trialing'
   and s.plan <> 'agence';
