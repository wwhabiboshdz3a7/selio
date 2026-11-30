import type { FastifyInstance } from "fastify";
import { computeStripeSignature } from "@selio/connectors";

/**
 * Stripe simulé (HTTP) pour les tests de l'API : sessions Checkout (modes « setup » et « payment »),
 * PaymentIntents, moyens de paiement du client, débits hors session scriptés (`chargeOutcomes`). Chaque
 * requête est enregistrée (méthode, chemin, corps form-urlencoded décodé, en-têtes). Aucun appel réseau : le
 * vrai `StripeClient` de Selio parle à ce `fetch`.
 */
export const STRIPE_TEST_KEY = "sk_test_placeholder0123456789";
export const STRIPE_TEST_WEBHOOK_SECRET = "whsec_test_secret_0123456789";

export interface StripeCall { method: string; url: string; body: Record<string, string>; headers: Record<string, string> }
export interface FakeStripeMethod { id: string; type: string; created: number; card: { brand: string; last4: string; exp_month: number; exp_year: number } }
interface FakeIntent { id: string; object: "payment_intent"; status: string; amount: number; currency: string; customer: string | null; payment_method: string | null; latest_charge: string | null; last_payment_error: unknown; metadata: Record<string, string> }
interface FakeSession { id: string; object: "checkout.session"; mode: "setup" | "payment"; url: string; status: string; payment_status: string; customer: string; client_reference_id: string; amount_total: number; currency: string; metadata: Record<string, string>; payment_intent: string | null; setup_intent: { id: string; status: string; payment_method: string | null } | null }

export const fakeCard = (id: string, createdIso: string, last4 = "4242"): FakeStripeMethod => ({ id, type: "card", created: Math.floor(new Date(createdIso).getTime() / 1000), card: { brand: "visa", last4, exp_month: 12, exp_year: 2030 } });

/** Sous-objet `metadata[clé]=valeur` d'un corps form-urlencoded. */
export function formObject(body: Record<string, string>, prefix: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(body)) if (k.startsWith(`${prefix}[`) && k.endsWith("]") && !k.slice(prefix.length + 1, -1).includes("[")) out[k.slice(prefix.length + 1, -1)] = v;
  return out;
}

/**
 * `customerPrefix` : un client par adresse (`cus_<préfixe>_<début de l'adresse>`) au lieu d'un client unique
 * `cus_test_1` ; `paymentMethodId` : identifiant de la carte du client (défaut `pm_test_1`).
 */
export function createFakeStripe(opts: { customerPrefix?: string; paymentMethodId?: string } = {}) {
  const sessions = new Map<string, FakeSession>();
  const intents = new Map<string, FakeIntent>();
  const calls: StripeCall[] = [];
  /** Issue des prochains débits hors session : « completed » (défaut), « failed » (refus sans erreur HTTP), « declined » (402), « processing ». */
  const chargeOutcomes: ("completed" | "failed" | "declined" | "processing")[] = [];
  const state = {
    paymentMethods: [fakeCard(opts.paymentMethodId ?? "pm_test_1", "2026-10-01T10:00:00Z")] as FakeStripeMethod[],
    /** Panne passagère simulée de la liste des moyens (une fois). */
    failPaymentMethodsOnce: false,
  };
  let n = 0;
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const expandSession = (s: FakeSession) => ({ ...s, payment_intent: s.payment_intent ? intents.get(s.payment_intent) ?? null : null });

  /**
   * Ce que le client aurait fait sur la page Stripe. Mode « setup » : AUTHORISED = carte enregistrée (0 €).
   * Mode « payment » : COMPLETED = payé ; DECLINED = carte refusée (la page reste ouverte, rien n'est débité).
   */
  const simulateFormPayment = (orderId: string, paymentMethodId: string, outcome: "AUTHORISED" | "COMPLETED" | "DECLINED") => {
    const s = sessions.get(orderId)!;
    if (s.mode === "setup") {
      s.setup_intent = { id: `seti_${orderId}`, status: outcome === "DECLINED" ? "requires_payment_method" : "succeeded", payment_method: outcome === "DECLINED" ? null : paymentMethodId };
      if (outcome !== "DECLINED") s.status = "complete";
      return;
    }
    const piId = s.payment_intent ?? `pi_cs_${++n}`;
    s.payment_intent = piId;
    intents.set(piId, { id: piId, object: "payment_intent", status: outcome === "DECLINED" ? "requires_payment_method" : "succeeded", amount: s.amount_total, currency: "eur", customer: s.customer, payment_method: outcome === "DECLINED" ? null : paymentMethodId, latest_charge: `ch_${piId}`, last_payment_error: outcome === "DECLINED" ? { code: "card_declined" } : null, metadata: s.metadata });
    if (outcome !== "DECLINED") Object.assign(s, { status: "complete", payment_status: "paid" });
  };

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body: Record<string, string> = {};
    if (typeof init?.body === "string") for (const [k, v] of new URLSearchParams(init.body)) body[k] = v;
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    const p = url.pathname;
    calls.push({ method, url: p + url.search, body, headers });
    if (method === "POST" && p === "/v1/customers") return json(200, { id: opts.customerPrefix ? `cus_${opts.customerPrefix}_${String(body.email ?? "x").split("@")[0]}` : "cus_test_1", email: body.email });
    if (method === "POST" && p === "/v1/checkout/sessions") {
      const id = `cs_test_${++n}`;
      const s: FakeSession = { id, object: "checkout.session", mode: body.mode === "setup" ? "setup" : "payment", url: `https://checkout.stripe.com/c/pay/${id}`, status: "open", payment_status: body.mode === "setup" ? "no_payment_required" : "unpaid", customer: body.customer ?? "cus_test_1", client_reference_id: body.client_reference_id ?? "", amount_total: Number(body["line_items[0][price_data][unit_amount]"] ?? 0), currency: "eur", metadata: formObject(body, "metadata"), payment_intent: null, setup_intent: null };
      sessions.set(id, s);
      return json(200, s);
    }
    const sm = /^\/v1\/checkout\/sessions\/([^/]+)(\/expire)?$/.exec(p);
    if (sm) {
      const s = sessions.get(sm[1]!);
      if (!s) return json(404, { error: { code: "resource_missing", message: "session" } });
      if (method === "POST" && sm[2]) {
        s.status = "expired";
        return json(200, expandSession(s));
      }
      return json(200, expandSession(s));
    }
    if (method === "POST" && p === "/v1/payment_intents") {
      const id = `pi_test_${++n}`;
      intents.set(id, { id, object: "payment_intent", status: "requires_payment_method", amount: Number(body.amount), currency: body.currency ?? "eur", customer: body.customer ?? null, payment_method: null, latest_charge: null, last_payment_error: null, metadata: formObject(body, "metadata") });
      return json(200, intents.get(id));
    }
    const pm = /^\/v1\/payment_intents\/([^/]+)(?:\/(confirm|cancel))?$/.exec(p);
    if (pm) {
      const pi = intents.get(pm[1]!);
      if (!pi) return json(404, { error: { code: "resource_missing", message: "payment_intent" } });
      if (method === "POST" && pm[2] === "confirm") {
        const outcome = chargeOutcomes.shift() ?? "completed";
        pi.payment_method = body.payment_method ?? null;
        pi.latest_charge = `ch_${pi.id}`;
        if (outcome === "declined") {
          Object.assign(pi, { status: "requires_payment_method", last_payment_error: { code: "card_declined" } });
          return json(402, { error: { type: "card_error", code: "card_declined", decline_code: "insufficient_funds", message: "Your card has insufficient funds." } });
        }
        if (outcome === "failed") Object.assign(pi, { status: "requires_payment_method", last_payment_error: { code: "card_declined" } });
        else pi.status = outcome === "processing" ? "processing" : "succeeded";
        return json(200, pi);
      }
      if (method === "POST" && pm[2] === "cancel") {
        pi.status = "canceled";
        return json(200, pi);
      }
      return json(200, pi);
    }
    if (method === "GET" && /^\/v1\/payment_methods\/[^/]+$/.test(p)) return json(200, { id: p.split("/").pop(), type: "card" });
    if (method === "GET" && /^\/v1\/customers\/[^/]+\/payment_methods$/.test(p)) {
      if (state.failPaymentMethodsOnce) {
        state.failPaymentMethodsOnce = false;
        return json(503, { error: { type: "api_error", message: "try again" } });
      }
      return json(200, { object: "list", data: state.paymentMethods });
    }
    return json(404, { error: { code: "resource_missing", message: p } });
  };

  /**
   * Livraison de webhook signée comme Stripe (`Stripe-Signature: t=…,v1=HMAC(t.corps)`), à partir d'un événement
   * commun : traduite dans l'événement Stripe correspondant selon l'objet (page `cs_…` ou débit `pi_…`).
   */
  const webhook = (app: FastifyInstance, event: "ORDER_AUTHORISED" | "ORDER_COMPLETED" | "ORDER_PAYMENT_FAILED" | "ORDER_CANCELLED", orderId: string, opts: { secret?: string; at?: number; orgId?: string } = {}) => {
    const session = sessions.get(orderId);
    let type: string;
    let object: Record<string, unknown>;
    if (orderId.startsWith("cs_")) {
      object = { id: orderId, object: "checkout.session", mode: session?.mode ?? "payment", client_reference_id: session?.client_reference_id ?? opts.orgId ?? null, payment_status: session?.mode === "setup" ? "no_payment_required" : event === "ORDER_COMPLETED" ? "paid" : "unpaid" };
      type = { ORDER_AUTHORISED: "checkout.session.completed", ORDER_COMPLETED: "checkout.session.completed", ORDER_PAYMENT_FAILED: "checkout.session.async_payment_failed", ORDER_CANCELLED: "checkout.session.expired" }[event];
    } else {
      object = { id: orderId, object: "payment_intent", metadata: { orgId: opts.orgId ?? "" } };
      type = { ORDER_AUTHORISED: "payment_intent.amount_capturable_updated", ORDER_COMPLETED: "payment_intent.succeeded", ORDER_PAYMENT_FAILED: "payment_intent.payment_failed", ORDER_CANCELLED: "payment_intent.canceled" }[event];
    }
    const payload = JSON.stringify({ id: `evt_${orderId}_${type}`, type, data: { object } });
    const t = Math.floor((opts.at ?? Date.now()) / 1000);
    return app.inject({ method: "POST", url: "/api/billing/webhook/stripe", payload, headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${computeStripeSignature(opts.secret ?? STRIPE_TEST_WEBHOOK_SECRET, t, payload)}` } });
  };

  return { sessions, intents, calls, chargeOutcomes, state, fetchImpl, simulateFormPayment, webhook };
}
