import { z } from "zod";
import { PAYMENT_MODES, PAYMENT_MODE_SETTINGS, STRIPE_NOT_AVAILABLE_MESSAGE, effectivePaymentMode, type BillingPaymentMode, type PaymentMode } from "@selio/contracts";
import { DEFAULT_REVOLUT_API_VERSION, RevolutClient } from "./revolut";
import { PaymentConfigError, type PaymentLogger, type PaymentProvider } from "./types";

const trimmed = z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined));
const bool = z.union([z.string(), z.boolean()]).optional().transform((v) => v === true || v === "true" || v === "1");

/**
 * Variables d'environnement du paiement (API et worker). Sans REVOLUT_SECRET_KEY, le paiement
 * est désactivé : aucune commande n'est créée et l'interface le dit. Le mode est « sandbox »
 * par défaut ; « live » exige REVOLUT_LIVE_ALLOWED=true (refus explicite sinon : une clé de
 * production ne s'active jamais par accident). Accepte aussi un environnement déjà parsé
 * (valeurs normalisées).
 */
export const paymentConfigSchema = z.object({
  REVOLUT_SECRET_KEY: trimmed,
  REVOLUT_WEBHOOK_SECRET: trimmed,
  REVOLUT_MODE: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.enum(PAYMENT_MODES).default("sandbox")),
  REVOLUT_API_VERSION: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : DEFAULT_REVOLUT_API_VERSION)),
  REVOLUT_LIVE_ALLOWED: bool,
  /**
   * « auto » (défaut) : Revolut si REVOLUT_SECRET_KEY est renseignée, sinon paiement simulé (essai sans carte,
   * aucun débit) ; « simulated » : simulé même avec Revolut ; « revolut » : Revolut seulement ; « stripe » :
   * emplacement réservé, REFUSÉ au démarrage tant que l'adaptateur Stripe n'existe pas. Même valeur dans l'API
   * et le worker.
   */
  PAYMENT_MODE: z.preprocess((v) => (typeof v === "string" ? (v.trim() === "" ? undefined : v.trim().toLowerCase()) : v), z.enum(PAYMENT_MODE_SETTINGS).default("auto")),
});
export type PaymentEnv = z.infer<typeof paymentConfigSchema>;

export interface PaymentConfig {
  provider: "revolut";
  secretKey: string;
  webhookSecret: string | null;
  mode: PaymentMode;
  apiVersion: string;
  liveAllowed: boolean;
}

/** Lit et vérifie la configuration ; `null` quand aucune clé n'est renseignée (paiement désactivé). */
export function loadPaymentConfig(env: Record<string, unknown> = process.env): PaymentConfig | null {
  const parsed = paymentConfigSchema.safeParse(env);
  if (!parsed.success) {
    throw new PaymentConfigError(`Configuration du paiement invalide : ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  const cfg = parsed.data;
  // Emplacement Stripe : la valeur est connue (docs/TUTORIELS.md, « Brancher Stripe ») mais aucun adaptateur
  // n'est encore écrit. Refus explicite plutôt qu'un démarrage qui laisserait croire que les paiements passent.
  if (cfg.PAYMENT_MODE === "stripe") throw new PaymentConfigError(STRIPE_NOT_AVAILABLE_MESSAGE);
  if (!cfg.REVOLUT_SECRET_KEY) {
    if (cfg.REVOLUT_MODE === "live" && !cfg.REVOLUT_LIVE_ALLOWED) throw new PaymentConfigError("REVOLUT_MODE=live exige REVOLUT_LIVE_ALLOWED=true (bac à sable par défaut).");
    return null;
  }
  if (!cfg.REVOLUT_SECRET_KEY.startsWith("sk_")) throw new PaymentConfigError("REVOLUT_SECRET_KEY invalide : une clé secrète Revolut commence par sk_.");
  if (cfg.REVOLUT_MODE === "live" && !cfg.REVOLUT_LIVE_ALLOWED) throw new PaymentConfigError("REVOLUT_MODE=live exige REVOLUT_LIVE_ALLOWED=true après validation (bac à sable par défaut).");
  return { provider: "revolut", secretKey: cfg.REVOLUT_SECRET_KEY, webhookSecret: cfg.REVOLUT_WEBHOOK_SECRET ?? null, mode: cfg.REVOLUT_MODE, apiVersion: cfg.REVOLUT_API_VERSION, liveAllowed: cfg.REVOLUT_LIVE_ALLOWED };
}

/** PAYMENT_MODE=simulated écrit explicitement (et non déduit de l'absence de clé Revolut). */
export function isExplicitSimulated(env: Record<string, unknown>): boolean {
  const parsed = paymentConfigSchema.shape.PAYMENT_MODE.safeParse(env.PAYMENT_MODE);
  return parsed.success && parsed.data === "simulated";
}

/** Mode de paiement effectif (PAYMENT_MODE et présence d'une clé Revolut) : « revolut » ou « simulated ». */
export function resolvePaymentMode(env: Record<string, unknown>, cfg: PaymentConfig | null): BillingPaymentMode {
  const parsed = paymentConfigSchema.shape.PAYMENT_MODE.safeParse(env.PAYMENT_MODE);
  return effectivePaymentMode(parsed.success ? parsed.data : "auto", cfg !== null);
}

/**
 * Messages de démarrage, jamais bloquants. Paiement simulé : la raison dite est la vraie — PAYMENT_MODE=simulated
 * choisi explicitement (`explicitSimulated`), ou mode « auto » sans clé Revolut.
 */
export function paymentStartupNotices(cfg: PaymentConfig | null, nodeEnv: string | undefined, mode?: BillingPaymentMode, opts: { explicitSimulated?: boolean } = {}): { level: "warn" | "info"; message: string }[] {
  const prod = nodeEnv === "production";
  if (mode === "simulated") {
    const reason = opts.explicitSimulated || cfg ? `PAYMENT_MODE=simulated choisi explicitement${cfg ? ", Revolut ignoré" : ""}` : "PAYMENT_MODE=auto et REVOLUT_SECRET_KEY absente";
    return [{ level: "info", message: `Paiement SIMULÉ (${reason}) : l'offre est enregistrée sans carte, l'essai court, rien n'est jamais débité ; à la fin de l'essai, le compte passe « en attente du paiement » (la bêta, elle, bloque à sa fin sans carte enregistrée).` }];
  }
  if (!cfg) return [{ level: prod ? "warn" : "info", message: "Paiement non configuré (REVOLUT_SECRET_KEY absente) : aucune commande ne peut être créée, l'abonnement reste en essai ou en accès de base." }];
  const out: { level: "warn" | "info"; message: string }[] = [];
  if (!cfg.webhookSecret) out.push({ level: "warn", message: "REVOLUT_WEBHOOK_SECRET absent : les webhooks Revolut sont refusés, aucun paiement ne sera confirmé automatiquement." });
  out.push({ level: cfg.mode === "live" ? "warn" : "info", message: `Paiement Revolut en mode ${cfg.mode === "live" ? "LIVE (argent réel)" : "bac à sable"} (API ${cfg.apiVersion}).` });
  return out;
}

/** Construit le fournisseur ; `null` sans configuration. Le `fetch` injectable sert aux tests. */
export function createPaymentProvider(cfg: PaymentConfig | null, opts: { fetchImpl?: typeof fetch; logger?: PaymentLogger } = {}): PaymentProvider | null {
  if (!cfg) return null;
  return new RevolutClient({ secretKey: cfg.secretKey, webhookSecret: cfg.webhookSecret, mode: cfg.mode, apiVersion: cfg.apiVersion, liveAllowed: cfg.liveAllowed, fetchImpl: opts.fetchImpl, logger: opts.logger });
}
