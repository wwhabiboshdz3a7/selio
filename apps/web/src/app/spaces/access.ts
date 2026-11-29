import { FILIALE_IDS, PAID_PLANS, isPlan, quotasForPlan, type FilialeId, type Plan, type PlanQuotas, type ServerCapabilities } from "@selio/contracts";

/**
 * Accès aux cinq filiales selon l'offre : SEUL endroit où cette règle est écrite (documentée dans
 * docs/GUIDE-TECHNIQUE.md §1.1, « Accès aux filiales »). Le hub en tire ses filiales actives et ses cadenas, la
 * recherche ses résultats verrouillés. La discussion sur les abonnements pourra changer ce tableau sans toucher
 * aux écrans.
 *
 * Règles actuelles, tirées des quotas déjà appliqués par le serveur (PLAN_QUOTAS) :
 * - Selio Manager : toutes les offres, accès de base compris ;
 * - Selio Studio : quota d'annonces Studio du plan supérieur à 0 (`studioListingsPerMonth`) → Pro et Agence ;
 * - Selio Track : quota de filtres suivis supérieur à 0 (`trackFiltersFollowed`, comme `trackAvailable`) → Pro et Agence ;
 * - Selio Bot : une offre payante (Starter, Pro, Agence) — « inclus selon votre forfait » ;
 * - Selio Compte : toutes les offres (services sur devis, checklist en autonomie).
 * L'essai et la bêta donnent le plan Pro : ils voient ce que Pro permet. Après la fin d'un abonnement, le
 * serveur ramène le plan à l'accès de base (« free »).
 *
 * Le cadenas du hub est un affichage : il ne retire rien. Les quotas restent appliqués par le serveur (Studio
 * et Track répondent 402 hors offre), et une adresse ouverte directement garde son comportement habituel.
 */
export type FilialeAccessRule = "always" | "paid_plan" | "studio_quota" | "track_quota";

export const FILIALE_ACCESS_RULES: Readonly<Record<FilialeId, { rule: FilialeAccessRule; description: string }>> = {
  selio: { rule: "always", description: "Toutes les offres, accès de base compris" },
  studio: { rule: "studio_quota", description: "Quota d'annonces Studio du plan supérieur à 0 (Pro et Agence)" },
  track: { rule: "track_quota", description: "Quota de filtres suivis du plan supérieur à 0 (Pro et Agence)" },
  bot: { rule: "paid_plan", description: "Une offre payante : Starter, Pro ou Agence (essai et bêta compris)" },
  generateur: { rule: "always", description: "Toutes les offres : services sur devis, checklist en autonomie" },
};

/** Message neutre d'une filiale verrouillée : aucun prix, aucun parcours de paiement (abonnements à décider). */
export const LOCKED_MESSAGE = "Disponible avec une offre supérieure — bientôt";

export interface FilialeAccessEntry {
  id: FilialeId;
  /** La filiale est comprise dans l'offre : active dans le hub. Faux : cadenas. */
  accessible: boolean;
  /** Branchée en réel sur ce serveur (capacités) ; la démonstration est toujours « en réel ». Information seulement. */
  live: boolean;
  rule: FilialeAccessRule;
}

export interface FilialeAccess {
  plan: Plan;
  filiales: Record<FilialeId, FilialeAccessEntry>;
  /** Filiales accessibles, dans l'ordre officiel. */
  accessible: FilialeId[];
  /** Filiales verrouillées, dans l'ordre officiel. */
  locked: FilialeId[];
  total: number;
}

function ruleAllows(rule: FilialeAccessRule, plan: Plan, quotas: PlanQuotas): boolean {
  switch (rule) {
    case "always":
      return true;
    case "paid_plan":
      return (PAID_PLANS as readonly string[]).includes(plan);
    case "studio_quota":
      return quotas.studioListingsPerMonth > 0;
    case "track_quota":
      return quotas.trackFiltersFollowed > 0;
  }
}

function isLive(id: FilialeId, caps: ServerCapabilities | null | undefined): boolean {
  if (!caps) return false;
  if (caps.demo) return true;
  if (id === "track") return caps.trackLive;
  if (id === "bot") return caps.radarLive;
  return true;
}

/**
 * Accès aux filiales pour une offre. `plan` inconnu → accès de base ; `quotas` absents → ceux du plan
 * (`quotasForPlan`) ; `capabilities` absentes → rien n'est « en réel » (l'accès, lui, n'en dépend pas).
 */
export function filialeAccess(plan: Plan | string | null | undefined, quotas: PlanQuotas | null | undefined, capabilities: ServerCapabilities | null | undefined): FilialeAccess {
  const p: Plan = isPlan(plan) ? plan : "free";
  const q = quotas ?? quotasForPlan(p);
  const filiales = Object.fromEntries(
    FILIALE_IDS.map((id) => {
      const { rule } = FILIALE_ACCESS_RULES[id];
      return [id, { id, rule, accessible: ruleAllows(rule, p, q), live: isLive(id, capabilities) }];
    }),
  ) as Record<FilialeId, FilialeAccessEntry>;
  const accessible = FILIALE_IDS.filter((id) => filiales[id].accessible);
  return { plan: p, filiales, accessible, locked: FILIALE_IDS.filter((id) => !filiales[id].accessible), total: FILIALE_IDS.length };
}

/** « Vous avez accès à 3 filiales sur 5 » (accord au singulier : « 1 filiale sur 5 »). */
export function accessSummary(access: Pick<FilialeAccess, "accessible" | "total">): string {
  const n = access.accessible.length;
  return `Vous avez accès à ${n} filiale${n > 1 ? "s" : ""} sur ${access.total}`;
}

/**
 * Filiales affichées dans le hub : les accessibles, moins celles retirées avec « − » (préférence `hubHidden`).
 * Retirer ne fait que masquer : une filiale retirée reste accessible partout ailleurs.
 */
export function hubLayout(access: Pick<FilialeAccess, "accessible" | "locked">, hidden: readonly FilialeId[] | null | undefined): { shown: FilialeId[]; hidden: FilialeId[]; locked: FilialeId[] } {
  const h = new Set(hidden ?? []);
  return { shown: access.accessible.filter((id) => !h.has(id)), hidden: access.accessible.filter((id) => h.has(id)), locked: access.locked };
}
