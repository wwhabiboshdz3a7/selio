import { createHmac, timingSafeEqual } from "node:crypto";
import {
  PaymentApiError,
  PaymentConfigError,
  type CheckoutOrder,
  type CreateOrderInput,
  type PaymentLogger,
  type PaymentOrderInfo,
  type PaymentProvider,
  type PaymentState,
  type PaymentWebhookEvent,
  type SavedPaymentMethod,
  type WebhookHeaders,
  type WebhookVerification,
} from "./types";

/**
 * Adaptateur Stripe, côté serveur uniquement, sans SDK (surface réduite, testable avec un `fetch` injecté). Il implémente l'interface neutre `PaymentProvider` : le service de
 * facturation de Selio (essai, remises des codes promo, factures SEL-…, relances, blocage de fin de bêta) ne
 * change pas, seul le prestataire change.
 *
 * Correspondance avec le vocabulaire de l'interface :
 * - « commande de formulaire » (`createCheckoutOrder`) = session Stripe Checkout (page de paiement HEBERGÉE par
 *   Stripe, identifiant `cs_…`) en mode « payment », avec `setup_future_usage=off_session` : le moyen de paiement
 *   est enregistré pour les débits suivants à l'initiative de Selio. Le « jeton » renvoyé est l'adresse de la
 *   page Stripe : le navigateur y est redirigé, aucune donnée de carte ne passe par Selio.
 * - capture « manual » (carte enregistrée pendant l'essai, changement de carte) = session Checkout en mode
 *   « setup » : Stripe enregistre le moyen de paiement SANS RIEN débiter ni réserver (0 €, aucune autorisation).
 * - « commande marchand » (`createOrder`) + `chargeSavedMethod` = PaymentIntent (`pi_…`) confirmé
 *   `off_session` avec le moyen enregistré (renouvellements, depuis le worker).
 * - Webhooks : signature `Stripe-Signature` (HMAC-SHA256 de `<t>.<corps brut>`, tolérance de cinq minutes),
 *   événements Stripe traduits vers les événements communs (`ORDER_COMPLETED`, `ORDER_AUTHORISED`, …).
 *   Un événement signé mais sans intérêt pour Selio est accusé (200) sans effet, pour que Stripe ne relivre pas.
 * - Journaux : méthode, chemin, statut et durée ; jamais la clé ni un corps complet.
 */
export const STRIPE_API_BASE = "https://api.stripe.com";
/** Version d'API figée (le compte Stripe peut en avoir une autre par défaut) ; réglable par STRIPE_API_VERSION. */
export const DEFAULT_STRIPE_API_VERSION = "2024-06-20";
export const STRIPE_WEBHOOK_TOLERANCE_MS = 5 * 60_000;

/**
 * Moyens de paiement Stripe que Selio sait proposer (réglables dans Selio Admin › Moyens de paiement). Tous
 * sont réutilisables pour les renouvellements à l'initiative du marchand. La carte inclut Apple Pay et
 * Google Pay (portefeuilles), affichés par Stripe quand l'appareil les permet.
 */
export const STRIPE_PAYMENT_METHOD_TYPES = ["card", "link", "paypal", "sepa_debit"] as const;
export type StripePaymentMethodType = (typeof STRIPE_PAYMENT_METHOD_TYPES)[number];

export interface StripeConfig {
  secretKey: string;
  /** Secret de signature des webhooks (`whsec_…`) ; sans lui, toute livraison est refusée. */
  webhookSecret?: string | null;
  /** Doit être explicitement `true` pour une clé live (`sk_live_…` ou `rk_live_…`). */
  liveAllowed?: boolean;
  apiVersion?: string;
  /**
   * Page de Selio où Stripe ramène le client après la page de paiement (ex. https://selio.fr/app/settings/billing).
   * `?paiement=ok` (ou `?paiement=annule`) y est ajouté.
   */
  returnUrl: string;
  fetchImpl?: typeof fetch;
  logger?: PaymentLogger;
  timeoutMs?: number;
  /** Remplace l'hôte (tests). */
  apiBase?: string;
}

const isLiveKey = (key: string) => /^(sk|rk)_live_/.test(key);
const isStripeSecretKey = (key: string) => /^(sk|rk)_(test|live)_[A-Za-z0-9]{6,}/.test(key);

/** Encodage `application/x-www-form-urlencoded` à la manière de Stripe (objets et tableaux en crochets). */
export function stripeFormEncode(params: Record<string, unknown>): string {
  const out: string[] = [];
  const walk = (prefix: string, value: unknown) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(`${prefix}[${i}]`, v));
      return;
    }
    if (typeof value === "object") {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) walk(`${prefix}[${k}]`, v);
      return;
    }
    out.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(value))}`);
  };
  for (const [k, v] of Object.entries(params)) walk(k, v);
  return out.join("&");
}

/** État commun d'un PaymentIntent Stripe. */
export function normalizeIntentState(status: unknown, hasError = false): PaymentState {
  switch (status) {
    case "succeeded":
      return "completed";
    case "requires_capture":
      return "authorised";
    case "canceled":
      return "cancelled";
    case "processing":
      return "processing";
    case "requires_payment_method":
      return hasError ? "failed" : "pending";
    case "requires_confirmation":
    case "requires_action":
      return "pending";
    default:
      return "processing";
  }
}

/** Signature attendue : HMAC-SHA256(secret, "<t>.<corps brut>") en hexadécimal. */
export function computeStripeSignature(secret: string, timestamp: string | number, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

/** Lit `t=…,v1=…,v1=…` (les signatures `v0` de test sont ignorées). */
export function parseStripeSignatureHeader(header: string): { timestamp: string | null; signatures: string[] } {
  let timestamp: string | null = null;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [k, ...rest] = part.trim().split("=");
    const v = rest.join("=").trim();
    if (k === "t") timestamp = v;
    else if (k === "v1" && /^[0-9a-f]{64}$/i.test(v)) signatures.push(v.toLowerCase());
  }
  return { timestamp, signatures };
}

function headerValue(headers: WebhookHeaders, name: string): string | null {
  const v = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(v)) return v.join(",");
  return typeof v === "string" && v.length > 0 ? v : null;
}

interface StripeEventObject {
  id?: unknown;
  object?: unknown;
  mode?: unknown;
  payment_status?: unknown;
  client_reference_id?: unknown;
  metadata?: Record<string, unknown> | null;
}

/** Événement Stripe → événement commun (null : signé, mais sans effet pour Selio). */
export function mapStripeEvent(type: string, obj: StripeEventObject): PaymentWebhookEvent | null {
  switch (type) {
    case "checkout.session.completed":
      // Mode « setup » : moyen de paiement enregistré, rien n'est débité (traité comme une carte enregistrée).
      if (obj.mode === "setup") return "ORDER_AUTHORISED";
      // « paid » : encaissé ; « unpaid » : paiement différé en cours (prélèvement SEPA).
      return obj.payment_status === "paid" || obj.payment_status === "no_payment_required" ? "ORDER_COMPLETED" : "ORDER_AUTHORISED";
    case "checkout.session.async_payment_succeeded":
      return "ORDER_COMPLETED";
    case "checkout.session.async_payment_failed":
      return "ORDER_PAYMENT_FAILED";
    case "checkout.session.expired":
      return "ORDER_CANCELLED";
    case "payment_intent.succeeded":
      return "ORDER_COMPLETED";
    case "payment_intent.amount_capturable_updated":
      return "ORDER_AUTHORISED";
    case "payment_intent.payment_failed":
      return "ORDER_PAYMENT_FAILED";
    case "payment_intent.canceled":
      return "ORDER_CANCELLED";
    default:
      return null;
  }
}

/**
 * Vérification pure (testable sans client) : signature, horodatage, corps, puis traduction de l'événement.
 * L'identifiant de commande est celui de l'objet Stripe (`cs_…` pour une page de paiement, `pi_…` pour un
 * débit à l'initiative de Selio) ; le service retrouve la commande de Selio par cet identifiant.
 */
export function verifyStripeWebhook(rawBody: string, headers: WebhookHeaders, secret: string | null | undefined, now: Date, toleranceMs = STRIPE_WEBHOOK_TOLERANCE_MS): WebhookVerification {
  if (!secret) return { ok: false, reason: "Webhook Stripe non configuré (STRIPE_WEBHOOK_SECRET absent)" };
  const header = headerValue(headers, "stripe-signature");
  if (!header) return { ok: false, reason: "En-tête Stripe-Signature absent" };
  const { timestamp, signatures } = parseStripeSignatureHeader(header);
  if (!timestamp || !/^\d{1,12}$/.test(timestamp)) return { ok: false, reason: "Horodatage illisible" };
  if (Math.abs(now.getTime() - Number(timestamp) * 1000) > toleranceMs) return { ok: false, reason: "Horodatage hors tolérance (rejeu ?)" };
  if (signatures.length === 0) return { ok: false, reason: "En-tête Stripe-Signature illisible" };
  const expected = Buffer.from(computeStripeSignature(secret, timestamp, rawBody), "hex");
  const match = signatures.some((c) => {
    const buf = Buffer.from(c, "hex");
    return buf.length === expected.length && timingSafeEqual(buf, expected);
  });
  if (!match) return { ok: false, reason: "Signature invalide" };
  let body: { type?: unknown; data?: { object?: StripeEventObject } };
  try {
    body = JSON.parse(rawBody) as typeof body;
  } catch {
    return { ok: false, reason: "Corps JSON invalide" };
  }
  const type = typeof body.type === "string" ? body.type : "";
  const obj = body.data?.object ?? {};
  const event = mapStripeEvent(type, obj);
  if (!event) return { ok: false, reason: `Événement sans effet pour Selio : ${type.slice(0, 60) || "(vide)"}`, acknowledge: true };
  if (typeof obj.id !== "string" || !obj.id) return { ok: false, reason: "Identifiant d'objet Stripe absent" };
  const ref = typeof obj.client_reference_id === "string" ? obj.client_reference_id : typeof obj.metadata?.orgId === "string" ? obj.metadata.orgId : null;
  return { ok: true, event, orderId: obj.id, merchantOrderRef: ref };
}

interface RawIntent {
  id?: unknown;
  status?: unknown;
  amount?: unknown;
  currency?: unknown;
  customer?: unknown;
  payment_method?: unknown;
  latest_charge?: unknown;
  last_payment_error?: unknown;
  metadata?: Record<string, unknown> | null;
}

interface RawSession {
  id?: unknown;
  url?: unknown;
  mode?: unknown;
  setup_intent?: unknown;
  status?: unknown;
  payment_status?: unknown;
  amount_total?: unknown;
  currency?: unknown;
  customer?: unknown;
  client_reference_id?: unknown;
  payment_intent?: unknown;
}

const idOf = (v: unknown): string | null => (typeof v === "string" && v ? v : v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string" ? (v as { id: string }).id : null);

function intentInfo(raw: RawIntent, extra: { token?: string | null; orderId?: string; merchantOrderRef?: string | null } = {}): PaymentOrderInfo {
  const id = idOf(raw.id);
  if (!id) throw new PaymentApiError(502, "invalid_response", "Réponse Stripe sans identifiant de paiement", false);
  return {
    orderId: extra.orderId ?? id,
    token: extra.token ?? null,
    state: normalizeIntentState(raw.status, Boolean(raw.last_payment_error)),
    amountCents: typeof raw.amount === "number" ? raw.amount : 0,
    currency: typeof raw.currency === "string" ? raw.currency.toUpperCase() : "EUR",
    customerId: idOf(raw.customer),
    merchantOrderRef: extra.merchantOrderRef ?? (typeof raw.metadata?.orgId === "string" ? raw.metadata.orgId : null),
    paymentAttempts: raw.latest_charge || raw.last_payment_error ? 1 : 0,
    paymentMethodId: raw.status === "succeeded" || raw.status === "requires_capture" ? idOf(raw.payment_method) : null,
  };
}

function sessionInfo(raw: RawSession): PaymentOrderInfo {
  const id = idOf(raw.id);
  if (!id) throw new PaymentApiError(502, "invalid_response", "Réponse Stripe sans identifiant de session", false);
  const ref = typeof raw.client_reference_id === "string" ? raw.client_reference_id : null;
  const token = typeof raw.url === "string" && raw.url ? raw.url : null;
  // Mode « setup » (carte enregistrée sans paiement) : « authorised » dès que le moyen est enregistré.
  if (raw.mode === "setup") {
    const si = raw.setup_intent && typeof raw.setup_intent === "object" ? (raw.setup_intent as { status?: unknown; payment_method?: unknown }) : null;
    const saved = si?.status === "succeeded" || (raw.status === "complete" && !si);
    return {
      orderId: id,
      token,
      state: raw.status === "expired" ? "cancelled" : saved ? "authorised" : "pending",
      amountCents: 0,
      currency: typeof raw.currency === "string" ? raw.currency.toUpperCase() : "EUR",
      customerId: idOf(raw.customer),
      merchantOrderRef: ref,
      paymentAttempts: saved ? 1 : 0,
      paymentMethodId: si?.status === "succeeded" ? idOf(si.payment_method) : null,
    };
  }
  const pi = raw.payment_intent;
  if (pi && typeof pi === "object") {
    const info = intentInfo(pi as RawIntent, { orderId: id, token, merchantOrderRef: ref });
    return { ...info, customerId: info.customerId ?? idOf(raw.customer), state: raw.status === "expired" && info.state === "pending" ? "cancelled" : info.state };
  }
  let state: PaymentState = "pending";
  if (raw.status === "expired") state = "cancelled";
  else if (raw.status === "complete") state = raw.payment_status === "paid" || raw.payment_status === "no_payment_required" ? "completed" : "processing";
  return {
    orderId: id,
    token,
    state,
    amountCents: typeof raw.amount_total === "number" ? raw.amount_total : 0,
    currency: typeof raw.currency === "string" ? raw.currency.toUpperCase() : "EUR",
    customerId: idOf(raw.customer),
    merchantOrderRef: ref,
    paymentAttempts: 0,
    paymentMethodId: null,
  };
}

const isSessionId = (id: string) => id.startsWith("cs_");

/** Moyens proposés sur la page de paiement : ceux réglés par l'équipe Selio (les inconnus sont ignorés). */
export function checkoutPaymentMethodTypes(requested: readonly string[] | undefined): StripePaymentMethodType[] | null {
  if (!requested || requested.length === 0) return null; // réglages du tableau de bord Stripe
  const known = requested.filter((t): t is StripePaymentMethodType => (STRIPE_PAYMENT_METHOD_TYPES as readonly string[]).includes(t));
  return known.length > 0 ? [...new Set(known)] : ["card"];
}

export class StripeClient implements PaymentProvider {
  readonly name = "stripe" as const;
  readonly testMode: boolean;
  readonly apiVersion: string;
  private readonly apiBase: string;
  private readonly fetchImpl: typeof fetch;
  private readonly secretKey: string;
  private readonly webhookSecret: string | null;
  private readonly returnUrl: string;
  private readonly logger: PaymentLogger | undefined;
  private readonly timeoutMs: number;

  constructor(config: StripeConfig) {
    const key = (config.secretKey ?? "").trim();
    if (!isStripeSecretKey(key)) throw new PaymentConfigError("Clé Stripe invalide (attendu une clé secrète sk_test_… ou sk_live_…, jamais la clé publique pk_…).");
    if (isLiveKey(key) && !config.liveAllowed) throw new PaymentConfigError("Clé Stripe live refusée : STRIPE_LIVE_ALLOWED doit être explicitement true après validation en mode test.");
    this.testMode = !isLiveKey(key);
    this.apiVersion = (config.apiVersion ?? DEFAULT_STRIPE_API_VERSION).trim() || DEFAULT_STRIPE_API_VERSION;
    if (!/^\d{4}-\d{2}-\d{2}(\.[a-z]+)?$/.test(this.apiVersion)) throw new PaymentConfigError("STRIPE_API_VERSION doit être une date AAAA-MM-JJ (éventuellement suivie de .nom).");
    let ret: URL;
    try {
      ret = new URL(config.returnUrl);
    } catch {
      throw new PaymentConfigError("Adresse de retour Stripe invalide (PUBLIC_WEB_URL).");
    }
    this.returnUrl = ret.toString();
    this.apiBase = (config.apiBase ?? STRIPE_API_BASE).replace(/\/+$/, "");
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch;
    this.secretKey = key;
    this.webhookSecret = config.webhookSecret?.trim() || null;
    this.logger = config.logger;
    this.timeoutMs = config.timeoutMs ?? 20_000;
  }

  get webhooksEnabled(): boolean {
    return this.webhookSecret !== null;
  }

  private returnTo(status: "ok" | "annule"): string {
    const u = new URL(this.returnUrl);
    u.searchParams.set("paiement", status);
    // {CHECKOUT_SESSION_ID} est remplacé par Stripe : il ne doit pas être encodé.
    return status === "ok" ? `${u.toString()}&session={CHECKOUT_SESSION_ID}` : u.toString();
  }

  private async request<T>(method: "GET" | "POST", path: string, params?: Record<string, unknown>): Promise<T> {
    const started = Date.now();
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.secretKey}`,
      accept: "application/json",
      "stripe-version": this.apiVersion,
    };
    let url = `${this.apiBase}${path}`;
    let body: string | undefined;
    if (params && method === "GET") {
      const qs = stripeFormEncode(params);
      if (qs) url += `${url.includes("?") ? "&" : "?"}${qs}`;
    } else if (method === "POST") {
      headers["content-type"] = "application/x-www-form-urlencoded";
      body = params ? stripeFormEncode(params) : "";
    }
    let res: Response;
    try {
      res = await this.fetchImpl(url, { method, headers, body, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (err) {
      this.logger?.warn({ provider: "stripe", method, path, ms: Date.now() - started }, "Stripe injoignable");
      throw new PaymentApiError(0, "network", `Stripe injoignable : ${err instanceof Error ? err.name : "erreur réseau"}`, true);
    }
    const text = await res.text();
    let json: unknown = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    this.logger?.info({ provider: "stripe", method, path: path.replace(/\/(cus|cs|pi|pm)_[A-Za-z0-9_]+/g, "/$1_…"), status: res.status, ms: Date.now() - started }, "appel Stripe");
    if (!res.ok) {
      const err = ((json as { error?: { code?: unknown; decline_code?: unknown; type?: unknown; message?: unknown } } | null)?.error ?? {}) as { code?: unknown; decline_code?: unknown; type?: unknown; message?: unknown };
      const code = typeof err.decline_code === "string" ? err.decline_code : typeof err.code === "string" ? err.code : typeof err.type === "string" ? err.type : `http_${res.status}`;
      const message = typeof err.message === "string" ? err.message.slice(0, 200) : "erreur";
      throw new PaymentApiError(res.status, code, `Stripe ${res.status} (${code}) : ${message}`, res.status === 429 || res.status >= 500 || res.status === 409);
    }
    if (json === null) throw new PaymentApiError(502, "invalid_response", "Réponse Stripe illisible (JSON attendu)", false);
    return json as T;
  }

  async createCustomer(input: { email: string; fullName: string }): Promise<{ customerId: string }> {
    const res = await this.request<{ id?: unknown }>("POST", "/v1/customers", { email: input.email, name: input.fullName.slice(0, 120), preferred_locales: ["fr"] });
    const id = idOf(res?.id);
    if (!id) throw new PaymentApiError(502, "invalid_response", "Réponse Stripe sans identifiant de client", false);
    return { customerId: id };
  }

  private metadata(input: CreateOrderInput): Record<string, string> {
    const meta: Record<string, string> = { orgId: input.orgId, plan: input.plan, ...(input.metadata ?? {}) };
    if (input.merchantOrderRef) meta.merchantOrderRef = input.merchantOrderRef.slice(0, 255);
    return meta;
  }

  private checkAmount(input: CreateOrderInput): void {
    // Carte enregistrée sans paiement (mode « setup ») : aucun montant.
    if (input.captureMode === "manual") return;
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new PaymentConfigError("Montant de commande invalide (entier en centimes, strictement positif).");
  }

  /**
   * Page de paiement hébergée par Stripe : le « jeton » est son adresse, vers laquelle le navigateur est redirigé.
   * Capture « manual » = enregistrement de la carte seul (mode « setup », 0 €, rien de débité ni réservé).
   */
  async createCheckoutOrder(input: CreateOrderInput): Promise<CheckoutOrder> {
    this.checkAmount(input);
    const metadata = this.metadata(input);
    const types = checkoutPaymentMethodTypes(input.paymentMethodTypes);
    if (input.captureMode === "manual") {
      if (!input.customerId) throw new PaymentConfigError("Enregistrement de carte sans client Stripe.");
      const setup = await this.request<RawSession>("POST", "/v1/checkout/sessions", {
        mode: "setup",
        locale: "fr",
        currency: input.currency.toLowerCase(),
        customer: input.customerId,
        client_reference_id: input.orgId,
        success_url: this.returnTo("ok"),
        cancel_url: this.returnTo("annule"),
        setup_intent_data: { description: input.description.slice(0, 1000), metadata },
        metadata,
        ...(types ? { payment_method_types: types } : {}),
      });
      const info = sessionInfo({ ...setup, mode: "setup" });
      if (!info.token) throw new PaymentApiError(502, "invalid_response", "Réponse Stripe sans adresse de page de paiement", false);
      return { orderId: info.orderId, token: info.token, customerId: info.customerId ?? input.customerId };
    }
    const params: Record<string, unknown> = {
      mode: "payment",
      locale: "fr",
      client_reference_id: input.orgId,
      success_url: this.returnTo("ok"),
      cancel_url: this.returnTo("annule"),
      billing_address_collection: "auto",
      line_items: [{ quantity: 1, price_data: { currency: input.currency.toLowerCase(), unit_amount: input.amountCents, product_data: { name: input.description.slice(0, 250) } } }],
      payment_intent_data: { capture_method: input.captureMode, setup_future_usage: "off_session", description: input.description.slice(0, 1000), metadata },
      metadata,
      ...(types ? { payment_method_types: types } : {}),
    };
    if (input.customerId) params.customer = input.customerId;
    else if (input.customerEmail) Object.assign(params, { customer_email: input.customerEmail, customer_creation: "always" });
    const session = await this.request<RawSession>("POST", "/v1/checkout/sessions", params);
    const info = sessionInfo(session);
    if (!info.token) throw new PaymentApiError(502, "invalid_response", "Réponse Stripe sans adresse de page de paiement", false);
    return { orderId: info.orderId, token: info.token, customerId: info.customerId ?? input.customerId ?? null };
  }

  /** Paiement sans formulaire (renouvellement) : PaymentIntent non confirmé, confirmé ensuite par `chargeSavedMethod`. */
  async createOrder(input: CreateOrderInput): Promise<PaymentOrderInfo> {
    this.checkAmount(input);
    const intent = await this.request<RawIntent>("POST", "/v1/payment_intents", {
      amount: input.amountCents,
      currency: input.currency.toLowerCase(),
      description: input.description.slice(0, 1000),
      capture_method: input.captureMode,
      payment_method_types: ["card"],
      metadata: this.metadata(input),
      ...(input.customerId ? { customer: input.customerId } : {}),
    });
    return intentInfo(intent);
  }

  /** Débit à l'initiative de Selio avec le moyen enregistré (`off_session`). Refus de la banque : PaymentApiError 402 non retentable. */
  async chargeSavedMethod(input: { orderId: string; paymentMethodId: string }): Promise<{ state: PaymentState }> {
    const pi = encodeURIComponent(input.orderId);
    // Moyen autre qu'une carte (Link, PayPal, SEPA) : le PaymentIntent doit l'accepter avant la confirmation.
    const pm = await this.request<{ type?: unknown }>("GET", `/v1/payment_methods/${encodeURIComponent(input.paymentMethodId)}`);
    if (typeof pm?.type === "string" && pm.type !== "card") await this.request("POST", `/v1/payment_intents/${pi}`, { payment_method_types: [pm.type] });
    // Un refus de la banque (402, avec son motif) remonte en erreur définitive : le service compte l'échec et garde le motif.
    const res = await this.request<RawIntent>("POST", `/v1/payment_intents/${pi}/confirm`, { payment_method: input.paymentMethodId, off_session: true });
    const state = normalizeIntentState(res.status, Boolean(res.last_payment_error));
    // Authentification demandée hors session : impossible sans le client, c'est un échec de débit (relances, email).
    return { state: res.status === "requires_action" ? "failed" : state };
  }

  async cancelOrder(orderId: string): Promise<{ state: PaymentState }> {
    if (!isSessionId(orderId)) {
      const res = await this.request<RawIntent>("POST", `/v1/payment_intents/${encodeURIComponent(orderId)}/cancel`);
      return { state: normalizeIntentState(res.status) };
    }
    const session = await this.request<RawSession>("GET", `/v1/checkout/sessions/${encodeURIComponent(orderId)}`, { expand: ["payment_intent", "setup_intent"] });
    // Mode « setup » : rien n'est réservé, donc rien à libérer ; une page encore ouverte est simplement expirée.
    if (session.mode === "setup") {
      if (session.status === "open") await this.request("POST", `/v1/checkout/sessions/${encodeURIComponent(orderId)}/expire`);
      return { state: "cancelled" };
    }
    const pi = session.payment_intent && typeof session.payment_intent === "object" ? (session.payment_intent as RawIntent) : null;
    const piId = idOf(session.payment_intent);
    if (piId && (!pi || ["requires_capture", "requires_payment_method", "requires_confirmation", "requires_action"].includes(String(pi.status)))) {
      const res = await this.request<RawIntent>("POST", `/v1/payment_intents/${encodeURIComponent(piId)}/cancel`);
      return { state: normalizeIntentState(res.status) };
    }
    if (session.status === "open") {
      await this.request("POST", `/v1/checkout/sessions/${encodeURIComponent(orderId)}/expire`);
      return { state: "cancelled" };
    }
    return { state: sessionInfo(session).state };
  }

  async getOrder(orderId: string): Promise<PaymentOrderInfo> {
    if (isSessionId(orderId)) return sessionInfo(await this.request<RawSession>("GET", `/v1/checkout/sessions/${encodeURIComponent(orderId)}`, { expand: ["payment_intent", "setup_intent"] }));
    return intentInfo(await this.request<RawIntent>("GET", `/v1/payment_intents/${encodeURIComponent(orderId)}`));
  }

  async listMerchantPaymentMethods(customerId: string): Promise<SavedPaymentMethod[]> {
    const res = await this.request<{ data?: unknown }>("GET", `/v1/customers/${encodeURIComponent(customerId)}/payment_methods`, { limit: 100 });
    const list = Array.isArray(res?.data) ? res.data : [];
    return list
      .map((raw): SavedPaymentMethod | null => {
        const r = raw as { id?: unknown; type?: unknown; created?: unknown; card?: { brand?: unknown; last4?: unknown; exp_month?: unknown; exp_year?: unknown } | null; sepa_debit?: { last4?: unknown } | null };
        const id = idOf(r.id);
        if (!id) return null;
        const card = r.type === "card" ? (r.card ?? {}) : null;
        return {
          id,
          type: r.type === "card" ? "card" : "other",
          brand: card && typeof card.brand === "string" ? card.brand : typeof r.type === "string" && r.type !== "card" ? r.type : null,
          last4: card && typeof card.last4 === "string" ? card.last4.slice(-4) : typeof r.sepa_debit?.last4 === "string" ? r.sepa_debit.last4.slice(-4) : null,
          expiryMonth: card && typeof card.exp_month === "number" ? card.exp_month : null,
          expiryYear: card && typeof card.exp_year === "number" ? card.exp_year : null,
          createdAt: typeof r.created === "number" ? new Date(r.created * 1000).toISOString() : null,
        };
      })
      .filter((m): m is SavedPaymentMethod => m !== null);
  }

  verifyWebhook(rawBody: string, headers: WebhookHeaders, now: Date): WebhookVerification {
    return verifyStripeWebhook(rawBody, headers, this.webhookSecret, now);
  }
}
