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

/**
 * Récap de la semaine : les 7 derniers jours comparés à la moyenne des 3 semaines d'avant (mêmes chiffres que le
 * rapport du jour, tirés du journal d'activité), plus le taux d'offres acceptées. Rien d'inventé : une semaine sans
 * historique n'affiche pas de comparaison.
 */
export interface WeeklyLine { key: string; label: string; count: number; average: number | null; trend: "up" | "down" | "flat" | null }
export interface WeeklyRecap { lines: WeeklyLine[]; total: number; automatic: number; acceptRate: number | null; sentence: string; weekKey: string }

const DAY = 86_400_000;

/** Moyenne lisible en français : une décimale au plus, virgule. */
export const formatAverage = (n: number): string => String(Math.round(n * 10) / 10).replace(".", ",");

/** Clé de la semaine ISO (lundi) d'une date : sert à montrer le récap comme « nouveau » une fois par semaine. */
export function weekKey(now: Date): string {
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

export function weeklyRecap(entries: readonly ActivityEntry[], now: Date): WeeklyRecap {
  const done = entries.filter((e) => e.status === "done");
  const t = now.getTime();
  const thisWeek = done.filter((e) => t - new Date(e.at).getTime() < 7 * DAY);
  const before = done.filter((e) => { const age = t - new Date(e.at).getTime(); return age >= 7 * DAY && age < 28 * DAY; });
  // Semaines d'historique réellement couvertes (au moins une action) : pas de moyenne sur des semaines vides d'avant l'inscription.
  const oldest = before.reduce((m, e) => Math.max(m, t - new Date(e.at).getTime()), 0);
  const weeksBefore = before.length ? Math.min(3, Math.max(1, Math.ceil((oldest - 7 * DAY) / (7 * DAY)))) : 0;
  const lines: WeeklyLine[] = METRICS.map((m) => {
    const count = thisWeek.filter((e) => m.verbs.includes(e.verb)).length;
    const average = weeksBefore ? before.filter((e) => m.verbs.includes(e.verb)).length / weeksBefore : null;
    const trend = average === null ? null : count > average * 1.1 ? "up" : count < average * 0.9 ? "down" : "flat";
    return { key: m.key, label: count > 1 ? m.many : m.one, count, average, trend } as WeeklyLine;
  }).filter((l) => l.count > 0 || (l.average ?? 0) > 0);
  const accepted = thisWeek.filter((e) => e.verb === "negotiation.accepted").length;
  const answered = thisWeek.filter((e) => e.verb === "negotiation.accepted" || e.verb === "negotiation.refused" || e.verb === "negotiation.countered").length;
  const acceptRate = answered ? accepted / answered : null;
  const automatic = thisWeek.filter((e) => e.automatic).length;
  const sales = lines.find((l) => l.key === "sales");
  const sentence = thisWeek.length === 0
    ? "Pas encore d'activité cette semaine : le récap se remplit dès que Selio répond, négocie ou que vous vendez."
    : `Cette semaine : ${thisWeek.length} action${thisWeek.length > 1 ? "s" : ""}, dont ${automatic} automatique${automatic > 1 ? "s" : ""}.${sales ? ` ${sales.count} ${sales.label}${sales.average !== null ? ` (moyenne : ${formatAverage(sales.average)} par semaine)` : ""}.` : ""}`;
  return { lines, total: thisWeek.length, automatic, acceptRate, sentence, weekKey: weekKey(now) };
}
