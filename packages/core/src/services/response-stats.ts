import { RESPONSE_STATS_KINDS, type ResponseStats, type ResponseStatsKind } from "@selio/contracts";
import { requireAction, withOrg, type OrgContext } from "../context";

/**
 * Analyse des réponses (messages aux favoris, négociation automatique) : messages envoyés par Selio sur les N
 * derniers jours, suivis d'une réponse de l'acheteur dans la conversation, puis d'un achat du même acheteur.
 * - favoris : tâches envoyées dont la clé commence par « ext.favorites: » (relance depuis l'extension) ;
 * - négociation : tâches envoyées par une règle « Négociation automatique ».
 * Aucune donnée nouvelle n'est gardée : tout est relu dans les tâches, les messages et les commandes.
 */
export async function responseStats(ctx: OrgContext, days = 30): Promise<ResponseStats[]> {
  requireAction(ctx, "automations.read");
  const span = Math.max(1, Math.min(365, Math.round(days)));
  return withOrg(ctx, async (tx) => {
    const since = new Date(ctx.services.now().getTime() - span * 86_400_000).toISOString();
    const out: ResponseStats[] = [];
    for (const kind of RESPONSE_STATS_KINDS) {
      const filter = kind === "favorites" ? "j.dedupe_key like 'ext.favorites:%'" : "r.kind = 'auto_negotiate'";
      const row = await tx.maybeOne<{ sent: string | number; replied: string | number; converted: string | number }>(
        `with sent as (
           select j.payload->>'conversationId' as conv, j.payload->>'customerId' as cust, coalesce(j.finished_at, j.updated_at) as at
             from jobs j left join automation_rules r on r.id = j.rule_id and r.org_id = j.org_id
            where j.org_id = $1 and j.kind = 'automation.send_message' and j.status = 'succeeded'
              and coalesce(j.finished_at, j.updated_at) >= $2 and ${filter}
         )
         select count(*) as sent,
                count(*) filter (where exists (select 1 from messages m where m.org_id = $1 and m.conversation_id = s.conv and m.direction = 'inbound' and m.created_at > s.at)) as replied,
                count(*) filter (where s.cust is not null and exists (select 1 from orders o where o.org_id = $1 and o.customer_id = s.cust and o.created_at > s.at)) as converted
           from sent s`,
        [tx.orgId, since],
      );
      out.push({ kind: kind as ResponseStatsKind, days: span, sent: Number(row?.sent ?? 0), replied: Number(row?.replied ?? 0), converted: Number(row?.converted ?? 0) });
    }
    return out;
  });
}
