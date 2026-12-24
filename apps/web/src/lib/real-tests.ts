import {
  REAL_TEST_CATEGORIES, REAL_TEST_CATEGORY_LABELS, REAL_TEST_RUN_STATUS_LABELS, REAL_TEST_STEP_STATUS_LABELS, realTestSummaryText, summarizeRealTestSteps,
  type RealTestCategory, type RealTestMetricValue, type RealTestRunView, type RealTestStepView,
} from "@selio/contracts";

/** Étapes regroupées par catégorie, dans l'ordre d'affichage (catégories vides omises). */
export function groupSteps(steps: readonly RealTestStepView[]): { category: RealTestCategory; label: string; steps: RealTestStepView[] }[] {
  return REAL_TEST_CATEGORIES.map((category) => ({ category, label: REAL_TEST_CATEGORY_LABELS[category], steps: steps.filter((s) => s.category === category).sort((a, b) => a.position - b.position) })).filter((g) => g.steps.length > 0);
}

/** « 1,2 s », « 850 ms », « 2 min 05 s ». */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1).replace(".", ",")} s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m} min ${String(s).padStart(2, "0")} s`;
}

/** Compte à rebours jusqu'à la reprise du scénario : « 59 min 12 s », « 45 s », « maintenant ». */
export function countdown(untilIso: string, now = Date.now()): string {
  const left = new Date(untilIso).getTime() - now;
  if (left <= 0) return "maintenant";
  const m = Math.floor(left / 60_000);
  const s = Math.floor((left % 60_000) / 1000);
  return m > 0 ? `${m} min ${String(s).padStart(2, "0")} s` : `${s} s`;
}

/** Libellés lisibles des mesures les plus courantes (clé brute sinon). */
const METRIC_LABELS: Record<string, string> = {
  latencyMs: "Temps de réponse (ms)", httpStatus: "Code HTTP", version: "Version", pickupMs: "Prise en charge (ms)", applied: "Dernière migration appliquée", expected: "Migration attendue",
  freeGb: "Espace libre (Go)", totalGb: "Espace total (Go)", freePercent: "Espace libre (%)", model: "Modèle", calls: "Appels", errors: "Échecs", p50Ms: "Médiane (ms)", p95Ms: "p95 (ms)",
  tokensPerSecond: "Jetons par seconde", firstLoadMs: "Chargement du modèle (ms)", ms: "Durée (ms)", dims: "Dimensions", totalMs: "Durée totale (ms)", comparables: "Comparables",
  method: "Méthode", priceCents: "Prix (centimes)", items: "Annonces retenues", seen: "Annonces lues", adapterVersion: "Adaptateur", found: "Annonce de test retrouvée", signal: "Signal de Vinted",
  memberDetected: "Compte Vinted détecté", lastSeenHoursAgo: "Extension vue il y a (h)", fullAutoEnabled: "Automatisation complète", deviceBound: "Navigateur lié",
};

export function metricLabel(key: string): string {
  if (METRIC_LABELS[key]) return METRIC_LABELS[key]!;
  if (key.startsWith("model_")) return `Modèle (${key.slice(6)})`;
  return key;
}

export function metricValue(v: RealTestMetricValue): string {
  if (v === null) return "—";
  if (typeof v === "boolean") return v ? "oui" : "non";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(v).replace(".", ",");
  return v;
}

const STATUS_MARK: Record<string, string> = { ok: "OK", warning: "AVERTISSEMENT", fail: "ÉCHEC", skipped: "IGNORÉ", pending: "EN ATTENTE", running: "EN COURS" };

/** Rapport en texte, à copier dans un message (aucun secret : le serveur n'en enregistre aucun). */
export function reportText(run: RealTestRunView, steps: readonly RealTestStepView[] = run.steps ?? []): string {
  const lines: string[] = [];
  lines.push(`Selio — tests réels du ${new Date(run.createdAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}`);
  lines.push(`État : ${REAL_TEST_RUN_STATUS_LABELS[run.status]}${run.connectionLabel ? ` · compte de test : ${run.connectionLabel}` : ""}`);
  lines.push(`Bilan : ${realTestSummaryText(summarizeRealTestSteps(steps))}`);
  if (run.error) lines.push(`Remarque : ${run.error}`);
  for (const g of groupSteps(steps)) {
    lines.push("", `## ${g.label}`);
    for (const s of g.steps) {
      lines.push(`- [${STATUS_MARK[s.status] ?? s.status}] ${s.name} (${formatDuration(s.durationMs)}) : ${s.message ?? ""}`.trimEnd());
      if (s.hint) lines.push(`  → ${s.hint}`);
    }
  }
  return lines.join("\n");
}

/** Rapport JSON (téléchargeable) : la batterie et ses étapes, telles que le serveur les rend. */
export function reportJson(run: RealTestRunView): string {
  return JSON.stringify({ ...run, steps: run.steps ?? [] }, null, 2);
}

export const STEP_STATUS_LABEL = REAL_TEST_STEP_STATUS_LABELS;

/** Référence Vinted tirée d'un numéro ou d'une adresse (…/inbox/123, …/inbox/<uuid>, …/items/456-jean). */
export function vintedRefFrom(input: string): string | null {
  const t = input.trim();
  if (/^\d{1,20}$/.test(t)) return t;
  const m = /\/inbox\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\d{1,20})(?:[/?#]|$)/i.exec(t) ?? /\/items\/(\d{1,20})/.exec(t);
  return m ? m[1]!.toLowerCase() : null;
}
