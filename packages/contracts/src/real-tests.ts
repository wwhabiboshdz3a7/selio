import { z } from "zod";
import { VINTED_CONVERSATION_REF } from "./cloud";

/**
 * Selio Admin › Tests réels : une batterie de vérifications de bout en bout lancée d'un clic sur la machine de
 * production (API, worker, base, Redis, IA, Studio, prix, photos, e-mails, paiement, Vinted, automatisations).
 *
 * Règles des résultats enregistrés : un nom, une catégorie, un état, une durée, quelques mesures (latences,
 * jetons par seconde, compteurs) et une phrase courte en français. JAMAIS un secret, le texte d'un message, le
 * pseudo d'un acheteur ni le texte d'une page lue.
 */

export const REAL_TEST_CATEGORIES = ["infrastructure", "ia", "studio", "prix", "stockage", "emails", "paiement", "vinted", "automatisations", "scenario"] as const;
export type RealTestCategory = (typeof REAL_TEST_CATEGORIES)[number];

export const REAL_TEST_CATEGORY_LABELS: Record<RealTestCategory, string> = {
  infrastructure: "Infrastructure",
  ia: "IA",
  studio: "Studio",
  prix: "Prix",
  stockage: "Stockage des photos",
  emails: "E-mails",
  paiement: "Paiement",
  vinted: "Vinted réel",
  automatisations: "Automatisations",
  scenario: "Scénario complet",
};

/** État d'une étape : en attente, en cours, puis OK, avertissement, échec ou ignorée (avec la raison). */
export const REAL_TEST_STEP_STATUSES = ["pending", "running", "ok", "warning", "fail", "skipped"] as const;
export type RealTestStepStatus = (typeof REAL_TEST_STEP_STATUSES)[number];

export const REAL_TEST_STEP_STATUS_LABELS: Record<RealTestStepStatus, string> = {
  pending: "en attente",
  running: "en cours",
  ok: "OK",
  warning: "avertissement",
  fail: "échec",
  skipped: "ignoré",
};

/** État d'une batterie : en file (le worker ne l'a pas encore prise), en cours, terminée, en échec, interrompue. */
export const REAL_TEST_RUN_STATUSES = ["queued", "running", "done", "failed", "interrupted"] as const;
export type RealTestRunStatus = (typeof REAL_TEST_RUN_STATUSES)[number];

export const REAL_TEST_RUN_STATUS_LABELS: Record<RealTestRunStatus, string> = {
  queued: "en attente du worker",
  running: "en cours",
  done: "terminée",
  failed: "en échec",
  interrupted: "interrompue",
};

/** Durée maximale d'une batterie : au-delà, les étapes restantes sont ignorées et la batterie est close. */
export const REAL_TESTS_MAX_MINUTES = 25;
/** Batteries gardées dans l'historique affiché. */
export const REAL_TESTS_HISTORY = 20;

/** Texte du message de test (étape facultative) : connu à l'avance, jamais celui d'un client. */
export const REAL_TEST_MESSAGE_TEXT = "Message de test Selio (vérification technique), merci de l'ignorer.";

/** Taille d'une photo du scénario en data URL (≈ 1,5 Mo d'image). */
export const REAL_TEST_PHOTO_MAX_CHARS = 2_100_000;

/** Référence Vinted (numéro de conversation ou d'annonce) : chiffres seulement. */
const vintedRef = z.string().trim().regex(/^\d{1,20}$/, "Numéro Vinted attendu (chiffres seulement).");
/** Case « J'autorise des actions réelles sur ce compte de test » : obligatoire, cochée, pour chaque action réelle. */
const explicitConsent = z.literal(true, { errorMap: () => ({ message: "Cochez « J'autorise des actions réelles sur ce compte de test » pour cette étape." }) });

/**
 * Lancement d'une batterie. `connectionId` : compte Vinted de test de l'équipe (null : étapes Vinted ignorées).
 * Les deux actions réelles sont FACULTATIVES, absentes par défaut, et exigent chacune leur case cochée.
 */
export const realTestsLaunchInput = z
  .object({
    connectionId: z.string().trim().min(1).max(64).nullable().default(null),
    /**
     * Compte Vinted d'un CLIENT (organisation hors équipe) : organisation du compte, et accord du client confirmé par
     * l'opérateur (case obligatoire). Les actions réelles se font alors sur le vrai compte du client.
     */
    clientOrgId: z.string().trim().min(1).max(64).nullable().default(null),
    clientConsent: z.literal(true, { errorMap: () => ({ message: "Cochez l'accord du client pour tester sur son compte." }) }).optional(),
    /** Recherche de test du catalogue (Track / Bot), quelques mots. */
    searchText: z.string().trim().min(2, "Recherche de test : 2 caractères au moins.").max(60, "Recherche de test : 60 caractères au plus.").default("jean levis 501"),
    sendMessage: z.object({ conversationRef: z.string().trim().toLowerCase().regex(VINTED_CONVERSATION_REF, "Conversation Vinted attendue (numéro ou lien)."), authorized: explicitConsent }).strict().nullable().default(null),
    republish: z.object({ listingRef: vintedRef, authorized: explicitConsent }).strict().nullable().default(null),
    /**
     * « Scénario complet » (facultatif, case d'accord obligatoire) : 3 à 8 photos d'un vrai article de test, réduites
     * par le navigateur (JPEG, PNG ou WebP en data URL) → annonce Studio → publication par l'extension → modification
     * après `editDelayMinutes` → réponses automatiques → lecture Track / Bot → suppression (si `cleanup`).
     */
    scenario: z
      .object({
        photos: z.array(z.string().max(REAL_TEST_PHOTO_MAX_CHARS, "Photo trop lourde : réduisez-la (1 600 px au plus).").regex(/^data:image\/(jpeg|png|webp);base64,/, "Photo JPEG, PNG ou WebP attendue.")).min(3, "Scénario complet : 3 photos au moins.").max(8, "Scénario complet : 8 photos au plus."),
        editDelayMinutes: z.number().int().min(1, "Délai : 1 minute au moins.").max(240, "Délai : 240 minutes au plus.").default(60),
        replyConversationRef: vintedRef.nullable().default(null),
        cleanup: z.boolean().default(true),
        authorized: explicitConsent,
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict();
export type RealTestsLaunchInput = z.input<typeof realTestsLaunchInput>;
export type RealTestsLaunch = z.output<typeof realTestsLaunchInput>;

/** Mesures d'une étape : nombres, booléens ou textes courts (noms de modèles, versions), clés en minuscules. */
export type RealTestMetricValue = number | boolean | string | null;
export type RealTestMetrics = Record<string, RealTestMetricValue>;

export interface RealTestStepView {
  id: string;
  position: number;
  key: string;
  category: RealTestCategory;
  name: string;
  status: RealTestStepStatus;
  durationMs: number | null;
  metrics: RealTestMetrics;
  message: string | null;
  /** Ce qu'il faut faire (étape en échec, ignorée ou à faire à la main). */
  hint: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface RealTestSummary {
  ok: number;
  warning: number;
  fail: number;
  skipped: number;
  total: number;
}

/** Options gardées avec la batterie (aucun texte de message, aucune donnée de compte). */
export interface RealTestRunOptions {
  searchText: string;
  sendMessage: boolean;
  republish: boolean;
  /** Scénario complet demandé (et ses réglages, sans photo). */
  scenario?: boolean;
  editDelayMinutes?: number;
  cleanup?: boolean;
  /** Compte d'un client (accord confirmé) : son organisation, pour retrouver le compte pendant la batterie. */
  clientOrgId?: string;
}

export interface RealTestRunView {
  id: string;
  status: RealTestRunStatus;
  /** Organisation d'où la batterie est lancée (celle de l'opérateur). */
  orgId: string | null;
  connectionId: string | null;
  /** Nom du compte Vinted de test choisi (compte de l'équipe). */
  connectionLabel: string | null;
  requestedBy: string | null;
  requestedByName: string | null;
  options: RealTestRunOptions;
  summary: RealTestSummary | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** Scénario complet : reprise prévue (modification après le délai) ; la batterie reste « en cours ». */
  resumeAt: string | null;
  steps?: RealTestStepView[];
}

/** Compte Vinted proposé dans le sélecteur : comptes de l'organisation de l'opérateur et des organisations de test désignées. */
export interface RealTestAccountView {
  connectionId: string;
  label: string;
  orgId: string;
  orgName: string;
  usage: "sale" | "purchase" | "personal";
  /** Vrai pour l'organisation de l'opérateur, faux pour une organisation de test désignée (REAL_TESTS_ORG_IDS). */
  ownOrg: boolean;
  /** Compte d'un client (hors équipe), proposé seulement dans la recherche « Compte d'un client ». */
  client?: boolean;
  cloud: { status: string; hasSession: boolean } | null;
  extension: { lastSeenAt: string | null; fullAuto: boolean; deviceBound: boolean } | null;
}

export interface RealTestsOverview {
  accounts: RealTestAccountView[];
  /** Réglages du serveur utiles au lancement (aucun secret). */
  config: { heavyActions: boolean; trackLive: boolean; cloudEnabled: boolean; designatedOrgs: number; maxMinutes: number };
  active: RealTestRunView | null;
  runs: RealTestRunView[];
}

/** « 18 OK · 2 avertissements · 1 échec · 3 ignorés » (zéros omis, sauf tout à zéro). */
export function realTestSummaryText(s: Pick<RealTestSummary, "ok" | "warning" | "fail" | "skipped">): string {
  const parts: string[] = [];
  if (s.ok) parts.push(`${s.ok} OK`);
  if (s.warning) parts.push(`${s.warning} avertissement${s.warning > 1 ? "s" : ""}`);
  if (s.fail) parts.push(`${s.fail} échec${s.fail > 1 ? "s" : ""}`);
  if (s.skipped) parts.push(`${s.skipped} ignoré${s.skipped > 1 ? "s" : ""}`);
  return parts.length ? parts.join(" · ") : "Aucune étape terminée";
}

/** Compte les étapes terminées par état. */
export function summarizeRealTestSteps(steps: readonly Pick<RealTestStepView, "status">[]): RealTestSummary {
  const s: RealTestSummary = { ok: 0, warning: 0, fail: 0, skipped: 0, total: steps.length };
  for (const st of steps) {
    if (st.status === "ok") s.ok++;
    else if (st.status === "warning") s.warning++;
    else if (st.status === "fail") s.fail++;
    else if (st.status === "skipped") s.skipped++;
  }
  return s;
}
