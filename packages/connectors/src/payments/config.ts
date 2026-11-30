import { z } from "zod";
import { PAYMENT_MODES, PAYMENT_MODE_SETTINGS, effectivePaymentMode, type BillingPaymentMode, type PaymentMode } from "@selio/contracts";
import { DEFAULT_REVOLUT_API_VERSION, RevolutClient } from "./revolut";
import { DEFAULT_STRIPE_API_VERSION, StripeClient } from "./stripe";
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
   * Stripe (page de paiement hébergée par Stripe) : clé secrète `sk_test_…` (mode test) puis `sk_live_…` (argent
   * réel, seulement avec STRIPE_LIVE_ALLOWED=true), secret du webhook `whsec_…`. Jamais la clé publique `pk_…`.
   * STRIPE_RETURN_URL : page où Stripe ramène le client (défaut : PUBLIC_WEB_URL + /app/settings/billing).
   */
  STRIPE_SECRET_KEY: trimmed,
  STRIPE_WEBHOOK_SECRET: trimmed,
  STRIPE_LIVE_ALLOWED: bool,
  STRIPE_API_VERSION: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : DEFAULT_STRIPE_API_VERSION)),
  STRIPE_RETURN_URL: trimmed,
  /**
   * « auto » (défaut) : Stripe si STRIPE_SECRET_KEY est renseignée, sinon Revolut si REVOLUT_SECRET_KEY l'est,
   * sinon paiement simulé (essai sans carte, aucun débit) ; « simulated » : simulé même avec un prestataire ;
   * « revolut » : Revolut seulement ; « stripe » : Stripe seulement. Même valeur dans l'API et le worker.
   */
  PAYMENT_MODE: z.preprocess((v) => (typeof v === "string" ? (v.trim() === "" ? undefined : v.trim().toLowerCase()) : v), z.enum(PAYMENT_MODE_SETTINGS).default("auto")),
});
export type PaymentEnv = z.infer<typeof paymentConfigSchema>;

export interface RevolutPaymentConfig {
  provider: "revolut";
  secretKey: string;
  webhookSecret: string | null;
  mode: PaymentMode;
  apiVersion: string;
  liveAllowed: boolean;
}

export interface StripePaymentConfig {
  provider: "stripe";
  secretKey: string;
  webhookSecret: string | null;
  /** « sandbox » pour une clé de test, « live » pour une clé réelle. */
  mode: PaymentMode;
  apiVersion: string;
  liveAllowed: boolean;
  returnUrl: string;
}

export type PaymentConfig = RevolutPaymentConfig | StripePaymentConfig;

const DEFAULT_PUBLIC_WEB_URL = "http://127.0.0.1:5173";

function stripeConfig(cfg: PaymentEnv, env: Record<string, unknown>): StripePaymentConfig {
  const key = cfg.STRIPE_SECRET_KEY!;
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

/** Lit et vérifie la configuration ; `null` quand aucune clé n'est renseignée (paiement désactivé). */
export function loadPaymentConfig(env: Record<string, unknown> = process.env): PaymentConfig | null {
  const parsed = paymentConfigSchema.safeParse(env);
  if (!parsed.success) {
    throw new PaymentConfigError(`Configuration du paiement invalide : ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  const cfg = parsed.data;
  // Stripe : choisi explicitement (PAYMENT_MODE=stripe), ou en « auto »/« simulated » dès que sa clé est là.
  if (cfg.PAYMENT_MODE === "stripe") return cfg.STRIPE_SECRET_KEY ? stripeConfig(cfg, env) : null;
  if (cfg.STRIPE_SECRET_KEY && cfg.PAYMENT_MODE !== "revolut") return stripeConfig(cfg, env);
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

/** Mode de paiement effectif (PAYMENT_MODE et prestataire configuré) : « stripe », « revolut » ou « simulated ». */
export function resolvePaymentMode(env: Record<string, unknown>, cfg: PaymentConfig | null): BillingPaymentMode {
  const parsed = paymentConfigSchema.shape.PAYMENT_MODE.safeParse(env.PAYMENT_MODE);
  return effectivePaymentMode(parsed.success ? parsed.data : "auto", cfg?.provider ?? null);
}

/**
 * Messages de démarrage, jamais bloquants. Paiement simulé : la raison dite est la vraie — PAYMENT_MODE=simulated
 * choisi explicitement (`explicitSimulated`), ou mode « auto » sans clé Revolut.
 */
export function paymentStartupNotices(cfg: PaymentConfig | null, nodeEnv: string | undefined, mode?: BillingPaymentMode, opts: { explicitSimulated?: boolean } = {}): { level: "warn" | "info"; message: string }[] {
  const prod = nodeEnv === "production";
  if (mode === "simulated") {
    const ignored = cfg ? `, ${cfg.provider === "stripe" ? "Stripe" : "Revolut"} ignoré` : "";
    const reason = opts.explicitSimulated || cfg ? `PAYMENT_MODE=simulated choisi explicitement${ignored}` : "PAYMENT_MODE=auto et aucune clé de paiement (STRIPE_SECRET_KEY, REVOLUT_SECRET_KEY)";
    return [{ level: "info", message: `Paiement SIMULÉ (${reason}) : l'offre est enregistrée sans carte, l'essai court, rien n'est jamais débité ; à la fin de l'essai, le compte passe « en attente du paiement » (la bêta, elle, bloque à sa fin sans carte enregistrée).` }];
  }
  if (!cfg) return [{ level: prod ? "warn" : "info", message: `Paiement non configuré (${mode === "stripe" ? "STRIPE_SECRET_KEY" : "REVOLUT_SECRET_KEY"} absente) : aucune commande ne peut être créée, l'abonnement reste en essai ou en accès de base.` }];
  const out: { level: "warn" | "info"; message: string }[] = [];
  if (cfg.provider === "stripe") {
    if (!cfg.webhookSecret) out.push({ level: "warn", message: "STRIPE_WEBHOOK_SECRET absent : les webhooks Stripe sont refusés, aucun paiement ne sera confirmé automatiquement." });
    out.push({ level: cfg.mode === "live" ? "warn" : "info", message: `Paiement Stripe en mode ${cfg.mode === "live" ? "LIVE (argent réel)" : "test"} (API ${cfg.apiVersion}, retour vers ${cfg.returnUrl}).` });
    return out;
  }
  if (!cfg.webhookSecret) out.push({ level: "warn", message: "REVOLUT_WEBHOOK_SECRET absent : les webhooks Revolut sont refusés, aucun paiement ne sera confirmé automatiquement." });
  out.push({ level: cfg.mode === "live" ? "warn" : "info", message: `Paiement Revolut en mode ${cfg.mode === "live" ? "LIVE (argent réel)" : "bac à sable"} (API ${cfg.apiVersion}).` });
  return out;
}

/** Construit le fournisseur ; `null` sans configuration. Le `fetch` injectable sert aux tests. */
export function createPaymentProvider(cfg: PaymentConfig | null, opts: { fetchImpl?: typeof fetch; logger?: PaymentLogger } = {}): PaymentProvider | null {
  if (!cfg) return null;
  if (cfg.provider === "stripe") return new StripeClient({ secretKey: cfg.secretKey, webhookSecret: cfg.webhookSecret, liveAllowed: cfg.liveAllowed, apiVersion: cfg.apiVersion, returnUrl: cfg.returnUrl, fetchImpl: opts.fetchImpl, logger: opts.logger });
  return new RevolutClient({ secretKey: cfg.secretKey, webhookSecret: cfg.webhookSecret, mode: cfg.mode, apiVersion: cfg.apiVersion, liveAllowed: cfg.liveAllowed, fetchImpl: opts.fetchImpl, logger: opts.logger });
}
