import type { ActivityEntry, ActivityVerb } from "@selio/contracts";

/**
 * Activité de l'équipe : ce que chaque membre a fait (photos, annonces Studio, annonces mises en ligne, messages,
 * commandes), compté dans le journal d'activité. Les actions automatiques (Selio, le bot) ne comptent pour personne.
 */
export const TEAM_METRICS: { key: string; label: string; verbs: ActivityVerb[] }[] = [
  { key: "photos", label: "Photos", verbs: ["item.photos_added", "item.captured"] },
  { key: "studio", label: "Annonces Studio", verbs: ["studio.listing_written", "item.studio_draft", "studio.prepared"] },
  { key: "items", label: "Articles créés", verbs: ["item.created", "item.imported"] },
  { key: "messages", label: "Messages", verbs: ["message.sent"] },
  { key: "orders", label: "Commandes", verbs: ["order.created", "order.shipped", "shipment.label_ready"] },
];

export interface MemberActivity { userId: string; name: string; counts: Record<string, number>; total: number; lastAt: string | null }

export function teamActivity(entries: readonly ActivityEntry[], members: readonly { userId: string; name: string }[]): MemberActivity[] {
  const rows = new Map<string, MemberActivity>(members.map((m) => [m.userId, { userId: m.userId, name: m.name, counts: Object.fromEntries(TEAM_METRICS.map((t) => [t.key, 0])), total: 0, lastAt: null }]));
  for (const e of entries) {
    if (e.status !== "done" || e.automatic || !e.actor.userId) continue;
    const row = rows.get(e.actor.userId);
    if (!row) continue;
    const metric = TEAM_METRICS.find((t) => t.verbs.includes(e.verb));
    if (metric) row.counts[metric.key] = (row.counts[metric.key] ?? 0) + 1;
    row.total++;
    if (!row.lastAt || e.at > row.lastAt) row.lastAt = e.at;
  }
  return [...rows.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "fr"));
}
