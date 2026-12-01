import type { ActivityEntry, ActivityVerb } from "@selio/contracts";

/**
 * Rapport du jour : ce que Selio (et l'équipe) a fait aujourd'hui, compté dans le journal d'activité et dit en
 * une phrase. Rien d'inventé : chaque chiffre est un nombre de lignes du journal.
 */
export interface DailyReport {
  total: number;
  automatic: number;
  lines: { key: string; label: string; count: number }[];
  sentence: string;
}

const METRICS: { key: string; one: string; many: string; verbs: ActivityVerb[] }[] = [
  { key: "replies", one: "réponse envoyée à un acheteur", many: "réponses envoyées aux acheteurs", verbs: ["automation.reply_sent", "message.sent", "bot.message_sent"] },
  { key: "followups", one: "relance envoyée", many: "relances envoyées", verbs: ["followup.sent"] },
  { key: "negotiation", one: "offre traitée", many: "offres traitées", verbs: ["negotiation.accepted", "negotiation.countered", "negotiation.refused", "bot.offer_answered"] },
  { key: "prices", one: "prix changé", many: "prix changés", verbs: ["item.price_changed"] },
  { key: "studio", one: "annonce rédigée par Studio", many: "annonces rédigées par Studio", verbs: ["studio.listing_written", "item.studio_draft"] },
  { key: "republished", one: "annonce republiée", many: "annonces republiées", verbs: ["item.republished"] },
  { key: "sales", one: "vente", many: "ventes", verbs: ["order.created"] },
  { key: "shipped", one: "colis expédié", many: "colis expédiés", verbs: ["order.shipped", "shipment.label_ready"] },
  { key: "purchases", one: "achat", many: "achats", verbs: ["purchase.done", "bot.purchase", "item.radar_bought"] },
];

export function dailyReport(entries: readonly ActivityEntry[]): DailyReport {
  const done = entries.filter((e) => e.status === "done");
  const lines = METRICS.map((m) => {
    const count = done.filter((e) => m.verbs.includes(e.verb)).length;
    return { key: m.key, label: count > 1 ? m.many : m.one, count };
  }).filter((l) => l.count > 0);
  const automatic = done.filter((e) => e.automatic).length;
  const parts = lines.map((l) => `${l.count} ${l.label}`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} et ${parts[parts.length - 1]}` : parts[0] ?? "";
  const sentence = done.length === 0
    ? "Rien pour l'instant aujourd'hui. Dès que le bot répond, qu'une offre arrive ou que Studio rédige une annonce, c'est compté ici."
    : lines.length === 0
      ? `Aujourd'hui, ${done.length} action${done.length > 1 ? "s" : ""} enregistrée${done.length > 1 ? "s" : ""} dans Selio${automatic ? `, dont ${automatic} faite${automatic > 1 ? "s" : ""} automatiquement` : ""}.`
      : `Aujourd'hui : ${list}.${automatic ? ` ${automatic} action${automatic > 1 ? "s" : ""} faite${automatic > 1 ? "s" : ""} automatiquement, sans clic de votre part.` : ""}`;
  return { total: done.length, automatic, lines, sentence };
}
