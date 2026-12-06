import { RESPONSE_STATS_KINDS, type NegotiationOutcomes, type ResponseStats, type ResponseStatsKind } from "@selio/contracts";
import type { Tx } from "@selio/db";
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
      const stats: ResponseStats = { kind: kind as ResponseStatsKind, days: span, sent: Number(row?.sent ?? 0), replied: Number(row?.replied ?? 0), converted: Number(row?.converted ?? 0) };
      if (kind === "negotiation") stats.outcomes = await negotiationOutcomesTx(tx, since);
      out.push(stats);
    }
    return out;
  });
}

/**
 * Ce que sont devenues les négociations de Selio (retour d'Ibrahim : « pourquoi ça n'a pas marché, délai ») :
 * une ligne par conversation négociée sur la période, relue dans les tâches de la règle « Négociation
 * automatique » (décision, raisons), les messages et les commandes. Rien de nouveau n'est gardé.
 */
export async function negotiationOutcomesTx(tx: Tx, since: string): Promise<NegotiationOutcomes> {
  const rows = await tx.query<{ conv: string; cust: string | null; firstAt: string | Date; lastSentAt: string | Date | null; accepted: string | number; countered: string | number; handed: string | number; replied: boolean; soldAt: string | Date | null; reasons: string[] | null }>(
    `with jobs_n as (
       select j.payload->>'conversationId' as conv, j.payload->>'customerId' as cust, j.payload->>'decision' as decision,
              j.payload->'reasons'->>0 as reason, j.status, coalesce(j.finished_at, j.updated_at) as at, j.created_at
         from jobs j join automation_rules r on r.id = j.rule_id and r.org_id = j.org_id
        where j.org_id = $1 and r.kind = 'auto_negotiate' and j.created_at >= $2 and j.payload ? 'decision'
     ), per as (
       select conv, max(cust) as cust, min(created_at) as first_at,
              max(at) filter (where status = 'succeeded' and decision in ('accept', 'counter')) as last_sent_at,
              count(*) filter (where decision = 'accept') as accepted,
              count(*) filter (where decision = 'counter') as countered,
              count(*) filter (where decision = 'escalate') as handed,
              array_remove(array_agg(reason) filter (where decision = 'escalate'), null) as reasons
         from jobs_n where conv is not null group by conv
     )
     select p.*,
            exists (select 1 from messages m where m.org_id = $1 and m.conversation_id::text = p.conv and m.direction = 'inbound'
                     and m.created_at > coalesce(p.last_sent_at, p.first_at)) as replied,
            (select min(o.created_at) from orders o where o.org_id = $1 and p.cust is not null and o.customer_id::text = p.cust and o.created_at > p.first_at) as sold_at
       from per p`,
    [tx.orgId, since],
  );
  const out: NegotiationOutcomes = { conversations: rows.length, accepted: 0, countered: 0, handedToSeller: 0, sold: 0, missed: { no_reply: 0, replied_no_sale: 0, handed_to_seller: 0 }, topHandoffReasons: [], medianHoursToSale: null };
  const delays: number[] = [];
  const reasons = new Map<string, number>();
  for (const r of rows) {
    out.accepted += Number(r.accepted);
    out.countered += Number(r.countered);
    out.handedToSeller += Number(r.handed);
    for (const reason of r.reasons ?? []) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    if (r.soldAt) {
      out.sold += 1;
      delays.push((new Date(r.soldAt).getTime() - new Date(r.firstAt).getTime()) / 3_600_000);
    } else if (Number(r.handed) > 0 && !r.lastSentAt) out.missed.handed_to_seller += 1;
    else if (r.replied) out.missed.replied_no_sale += 1;
    else out.missed.no_reply += 1;
  }
  out.topHandoffReasons = [...reasons].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([reason, count]) => ({ reason, count }));
  if (delays.length > 0) {
    delays.sort((a, b) => a - b);
    const mid = Math.floor(delays.length / 2);
    const median = delays.length % 2 ? delays[mid]! : (delays[mid - 1]! + delays[mid]!) / 2;
    out.medianHoursToSale = Math.round(median * 10) / 10;
  }
  return out;
}
