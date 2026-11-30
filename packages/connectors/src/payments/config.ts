import { z } from "zod";
import { PAYMENT_MODE_SETTINGS, REVOLUT_REMOVED_MESSAGE, effectivePaymentMode, type BillingPaymentMode, type PaymentMode } from "@selio/contracts";
import { DEFAULT_STRIPE_API_VERSION, StripeClient } from "./stripe";
import { PaymentConfigError, type PaymentLogger, type PaymentProvider } from "./types";

const trimmed = z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined));
const bool = z.union([z.string(), z.boolean()]).optional().transform((v) => v === true || v === "true" || v === "1");

/**
 * Variables d'environnement du paiement (API et worker). Stripe est le seul prestataire (Revolut a été retiré).
 * Sans STRIPE_SECRET_KEY, le paiement est simulé (PAYMENT_MODE=auto) ou « non configuré » (PAYMENT_MODE=stripe).
 * Une clé live (`sk_live_…`) exige STRIPE_LIVE_ALLOWED=true : une clé de production ne s'active jamais par
 * accident. Accepte aussi un environnement déjà parsé (valeurs normalisées).
 */
export const paymentConfigSchema = z.object({
  /**
   * Clé secrète `sk_test_…` (mode test) puis `sk_live_…` (argent réel, seulement avec STRIPE_LIVE_ALLOWED=true),
   * secret du webhook `whsec_…`. Jamais la clé publique `pk_…`. STRIPE_RETURN_URL : page où Stripe ramène le
   * client (défaut : PUBLIC_WEB_URL + /app/settings/billing).
   */
  STRIPE_SECRET_KEY: trimmed,
  STRIPE_WEBHOOK_SECRET: trimmed,
  STRIPE_LIVE_ALLOWED: bool,
  STRIPE_API_VERSION: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : DEFAULT_STRIPE_API_VERSION)),
  STRIPE_RETURN_URL: trimmed,
  /**
   * « auto » (défaut) : Stripe si STRIPE_SECRET_KEY est renseignée, sinon paiement simulé (essai sans carte,
   * aucun débit) ; « simulated » : simulé même avec Stripe ; « stripe » : Stripe seulement. « revolut » est
   * refusé avec un message clair (prestataire retiré). Même valeur dans l'API et le worker.
   */
  PAYMENT_MODE: z.preprocess((v) => (typeof v === "string" ? (v.trim() === "" ? undefined : v.trim().toLowerCase()) : v), z.enum([...PAYMENT_MODE_SETTINGS, "revolut"]).default("auto")),
});
export type PaymentEnv = z.infer<typeof paymentConfigSchema>;

export interface PaymentConfig {
  provider: "stripe";
  secretKey: string;
  webhookSecret: string | null;
  /** « sandbox » pour une clé de test, « live » pour une clé réelle. */
  mode: PaymentMode;
  apiVersion: string;
  liveAllowed: boolean;
  returnUrl: string;
}
/** Ancien nom (quand deux prestataires coexistaient). */
export type StripePaymentConfig = PaymentConfig;

const DEFAULT_PUBLIC_WEB_URL = "http://127.0.0.1:5173";

function parseEnv(env: Record<string, unknown>): PaymentEnv {
  const parsed = paymentConfigSchema.safeParse(env);
  if (!parsed.success) {
    throw new PaymentConfigError(`Configuration du paiement invalide : ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  if (parsed.data.PAYMENT_MODE === "revolut") throw new PaymentConfigError(REVOLUT_REMOVED_MESSAGE);
  return parsed.data;
}

/** Lit et vérifie la configuration ; `null` quand aucune clé Stripe n'est renseignée (paiement simulé ou non configuré). */
export function loadPaymentConfig(env: Record<string, unknown> = process.env): PaymentConfig | null {
  const cfg = parseEnv(env);
  const key = cfg.STRIPE_SECRET_KEY;
  if (!key) return null;
  if (key.startsWith("pk_")) throw new PaymentConfigError("STRIPE_SECRET_KEY contient la clé PUBLIQUE (pk_…) : mettez la clé SECRÈTE (sk_test_… ou sk_live_…).");
  if (!/^(sk|rk)_(test|live)_/.test(key)) throw new PaymentConfigError("STRIPE_SECRET_KEY invalide : une clé secrète Stripe commence par sk_test_ ou sk_live_.");
  const live = /^(sk|rk)_live_/.test(key);
  if (live && !cfg.STRIPE_LIVE_ALLOWED) throw new PaymentConfigError("Clé Stripe live (sk_live_…) refusée sans STRIPE_LIVE_ALLOWED=true : validez d'abord tout en mode test (sk_test_…).");
  if (cfg.STRIPE_WEBHOOK_SECRET && !cfg.STRIPE_WEBHOOK_SECRET.startsWith("whsec_")) throw new PaymentConfigError("STRIPE_WEBHOOK_SECRET invalide : le secret de signature d'un webhook Stripe commence par whsec_.");
  const base = typeof env.PUBLIC_WEB_URL === "string" && env.PUBLIC_WEB_URL.trim() ? env.PUBLIC_WEB_URL.trim() : DEFAULT_PUBLIC_WEB_URL;
  const returnUrl = cfg.STRIPE_RETURN_URL ?? `${base.replace(/\/+$/, "")}/app/settings/billing`;
  try {
    new URL(returnUrl);
  } catch {
    throw new PaymentConfigError("STRIPE_RETURN_URL (ou PUBLIC_WEB_URL) invalide : adresse complète attendue (https://…).");
  }
  return { provider: "stripe", secretKey: key, webhookSecret: cfg.STRIPE_WEBHOOK_SECRET ?? null, mode: live ? "live" : "sandbox", apiVersion: cfg.STRIPE_API_VERSION, liveAllowed: cfg.STRIPE_LIVE_ALLOWED, returnUrl };
}

/** PAYMENT_MODE=simulated écrit explicitement (et non déduit de l'absence de clé Stripe). */
export function isExplicitSimulated(env: Record<string, unknown>): boolean {
  const parsed = paymentConfigSchema.shape.PAYMENT_MODE.safeParse(env.PAYMENT_MODE);
  return parsed.success && parsed.data === "simulated";
}

/** Mode de paiement effectif (PAYMENT_MODE et clé Stripe) : « stripe » ou « simulated ». */
export function resolvePaymentMode(env: Record<string, unknown>, cfg: PaymentConfig | null): BillingPaymentMode {
  const parsed = paymentConfigSchema.shape.PAYMENT_MODE.safeParse(env.PAYMENT_MODE);
  const setting = parsed.success && parsed.data !== "revolut" ? parsed.data : "auto";
  return effectivePaymentMode(setting, cfg ? "stripe" : null);
}

/**
 * Messages de démarrage, jamais bloquants. Paiement simulé : la raison dite est la vraie — PAYMENT_MODE=simulated
 * choisi explicitement (`explicitSimulated`), ou mode « auto » sans clé Stripe.
 */
export function paymentStartupNotices(cfg: PaymentConfig | null, nodeEnv: string | undefined, mode?: BillingPaymentMode, opts: { explicitSimulated?: boolean } = {}): { level: "warn" | "info"; message: string }[] {
  const prod = nodeEnv === "production";
  if (mode === "simulated") {
    const reason = opts.explicitSimulated || cfg ? `PAYMENT_MODE=simulated choisi explicitement${cfg ? ", Stripe ignoré" : ""}` : "PAYMENT_MODE=auto et STRIPE_SECRET_KEY absente";
    return [{ level: "info", message: `Paiement SIMULÉ (${reason}) : l'offre est enregistrée sans carte, l'essai court, rien n'est jamais débité ; à la fin de l'essai, le compte passe « en attente du paiement » (la bêta, elle, bloque à sa fin sans paiement).` }];
  }
  if (!cfg) return [{ level: prod ? "warn" : "info", message: "Paiement non configuré (STRIPE_SECRET_KEY absente) : aucune commande ne peut être créée, l'abonnement reste en essai ou en accès de base." }];
  const out: { level: "warn" | "info"; message: string }[] = [];
  if (!cfg.webhookSecret) out.push({ level: "warn", message: "STRIPE_WEBHOOK_SECRET absent : les webhooks Stripe sont refusés, aucun paiement ne sera confirmé automatiquement." });
  out.push({ level: cfg.mode === "live" ? "warn" : "info", message: `Paiement Stripe en mode ${cfg.mode === "live" ? "LIVE (argent réel)" : "test"} (API ${cfg.apiVersion}, retour vers ${cfg.returnUrl}).` });
  return out;
}

/** Construit le prestataire ; `null` sans configuration. Le `fetch` injectable sert aux tests. */
export function createPaymentProvider(cfg: PaymentConfig | null, opts: { fetchImpl?: typeof fetch; logger?: PaymentLogger } = {}): PaymentProvider | null {
  if (!cfg) return null;
  return new StripeClient({ secretKey: cfg.secretKey, webhookSecret: cfg.webhookSecret, liveAllowed: cfg.liveAllowed, apiVersion: cfg.apiVersion, returnUrl: cfg.returnUrl, fetchImpl: opts.fetchImpl, logger: opts.logger });
}
