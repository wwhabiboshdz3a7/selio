import { describe, expect, it } from "vitest";
import { createPaymentProvider, loadPaymentConfig, paymentStartupNotices, resolvePaymentMode } from "./config";
import { StripeClient, checkoutPaymentMethodTypes, computeStripeSignature, mapStripeEvent, normalizeIntentState, parseStripeSignatureHeader, stripeFormEncode, verifyStripeWebhook } from "./stripe";
import { PaymentApiError, PaymentConfigError } from "./types";

/** HTTP simulé : enregistre chaque requête (URL, méthode, en-têtes, corps form-urlencoded décodé) et répond selon un script. */
interface Recorded { method: string; url: string; headers: Record<string, string>; form: Record<string, string> }
function fakeFetch(script: (req: Recorded) => { status: number; body?: unknown }) {
  const calls: Recorded[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    const form: Record<string, string> = {};
    if (typeof init?.body === "string") for (const [k, v] of new URLSearchParams(init.body)) form[k] = v;
    const rec: Recorded = { method: init?.method ?? "GET", url: String(input), headers, form };
    calls.push(rec);
    const r = script(rec);
    return new Response(r.body === undefined ? "" : JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  };
  return { calls, fetchImpl };
}

const KEY = "sk_test_placeholder0123456789";
const WHSEC = "whsec_placeholder_secret";
const RETURN = "https://selio.example/app/settings/billing";

describe("StripeClient : configuration", () => {
  it("refuse la clé publique, une clé live sans autorisation explicite ; mode test pour sk_test_", () => {
    expect(() => new StripeClient({ secretKey: "pk_test_123456789", returnUrl: RETURN })).toThrow(PaymentConfigError);
    expect(() => new StripeClient({ secretKey: "sk_live_123456789", returnUrl: RETURN })).toThrow(/STRIPE_LIVE_ALLOWED/);
    expect(() => new StripeClient({ secretKey: KEY, returnUrl: "pas une adresse" })).toThrow(PaymentConfigError);
    expect(new StripeClient({ secretKey: KEY, returnUrl: RETURN }).testMode).toBe(true);
    expect(new StripeClient({ secretKey: "sk_live_123456789", returnUrl: RETURN, liveAllowed: true }).testMode).toBe(false);
  });

  it("lit l'environnement : Stripe prioritaire en « auto », Revolut gardé avec PAYMENT_MODE=revolut, messages clairs", () => {
    const cfg = loadPaymentConfig({ STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: WHSEC, PUBLIC_WEB_URL: "https://selio.example/" });
    expect(cfg).toMatchObject({ provider: "stripe", mode: "sandbox", webhookSecret: WHSEC, returnUrl: RETURN });
    expect(resolvePaymentMode({}, cfg)).toBe("stripe");
    expect(createPaymentProvider(cfg)?.name).toBe("stripe");
    expect(loadPaymentConfig({ STRIPE_SECRET_KEY: KEY, REVOLUT_SECRET_KEY: "sk_revolut_0123456789", PAYMENT_MODE: "revolut" })?.provider).toBe("revolut");
    expect(loadPaymentConfig({ STRIPE_SECRET_KEY: KEY, PAYMENT_MODE: "stripe" })?.provider).toBe("stripe");
    expect(() => loadPaymentConfig({ STRIPE_SECRET_KEY: "pk_test_abcdef" })).toThrow(/PUBLIQUE/);
    expect(() => loadPaymentConfig({ STRIPE_SECRET_KEY: "sk_live_abcdef" })).toThrow(/STRIPE_LIVE_ALLOWED/);
    expect(loadPaymentConfig({ STRIPE_SECRET_KEY: "sk_live_abcdef", STRIPE_LIVE_ALLOWED: "true" })?.mode).toBe("live");
    expect(() => loadPaymentConfig({ STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: "wsk_x" })).toThrow(/whsec_/);
    expect(paymentStartupNotices(loadPaymentConfig({ STRIPE_SECRET_KEY: KEY }), "production", "stripe").map((n) => n.message).join(" ")).toMatch(/STRIPE_WEBHOOK_SECRET absent.*mode test/);
    expect(paymentStartupNotices(null, "production", "stripe")[0]?.message).toMatch(/STRIPE_SECRET_KEY absente/);
    expect(resolvePaymentMode({ PAYMENT_MODE: "simulated" }, cfg)).toBe("simulated");
  });
});

describe("StripeClient : appels HTTP (simulés)", () => {
  it("crée une page de paiement hébergée : capture, enregistrement pour les renouvellements, retour vers Selio, moyens réglés", async () => {
    const { calls, fetchImpl } = fakeFetch((req) => {
      if (req.url.endsWith("/v1/customers")) return { status: 200, body: { id: "cus_1" } };
      if (req.url.endsWith("/v1/checkout/sessions")) return { status: 200, body: { id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1", status: "open", customer: "cus_1", amount_total: 100, currency: "eur", client_reference_id: "org-1" } };
      return { status: 404, body: { error: { code: "resource_missing", message: "?" } } };
    });
    const client = new StripeClient({ secretKey: KEY, returnUrl: RETURN, fetchImpl });
    expect(await client.createCustomer({ email: "a@b.fr", fullName: "Alice" })).toEqual({ customerId: "cus_1" });
    const order = await client.createCheckoutOrder({ orgId: "org-1", plan: "pro", amountCents: 100, currency: "EUR", customerId: "cus_1", captureMode: "manual", description: "Vérification", metadata: { kind: "trial_authorisation" }, merchantOrderRef: "org-1", paymentMethodTypes: ["card", "sepa_debit", "paypal"] });
    expect(order).toEqual({ orderId: "cs_test_1", token: "https://checkout.stripe.com/c/pay/cs_test_1", customerId: "cus_1" });
    const req = calls[1]!;
    expect(req.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(req.headers["stripe-version"]).toBeTruthy();
    expect(req.form).toMatchObject({
      mode: "payment",
      customer: "cus_1",
      "line_items[0][price_data][unit_amount]": "100",
      "line_items[0][price_data][currency]": "eur",
      "payment_intent_data[capture_method]": "manual",
      "payment_intent_data[setup_future_usage]": "off_session",
      "metadata[kind]": "trial_authorisation",
      "metadata[orgId]": "org-1",
      client_reference_id: "org-1",
      // SEPA retiré : pas d'autorisation sans débit.
      "payment_method_types[0]": "card",
      "payment_method_types[1]": "paypal",
    });
    expect(req.form["payment_method_types[2]"]).toBeUndefined();
    expect(req.form.success_url).toBe(`${RETURN}?paiement=ok&session={CHECKOUT_SESSION_ID}`);
    expect(req.form.cancel_url).toBe(`${RETURN}?paiement=annule`);
  });

  it("renouvellement : PaymentIntent puis confirmation hors session ; un refus de la banque vaut « failed »", async () => {
    let decline = false;
    const { calls, fetchImpl } = fakeFetch((req) => {
      if (req.url.endsWith("/v1/payment_intents")) return { status: 200, body: { id: "pi_1", status: "requires_payment_method", amount: 2499, currency: "eur", customer: "cus_1", metadata: { orgId: "org-1" } } };
      if (req.url.includes("/v1/payment_methods/pm_card")) return { status: 200, body: { id: "pm_card", type: "card" } };
      if (req.url.includes("/v1/payment_methods/pm_sepa")) return { status: 200, body: { id: "pm_sepa", type: "sepa_debit" } };
      if (req.url.endsWith("/v1/payment_intents/pi_1")) return { status: 200, body: { id: "pi_1", status: "requires_payment_method" } };
      if (req.url.endsWith("/confirm")) return decline ? { status: 402, body: { error: { type: "card_error", code: "card_declined", decline_code: "insufficient_funds", message: "Your card has insufficient funds." } } } : { status: 200, body: { id: "pi_1", status: "succeeded" } };
      return { status: 404, body: {} };
    });
    const client = new StripeClient({ secretKey: KEY, returnUrl: RETURN, fetchImpl });
    const po = await client.createOrder({ orgId: "org-1", plan: "pro", amountCents: 2499, currency: "EUR", customerId: "cus_1", captureMode: "automatic", description: "Renouvellement" });
    expect(po).toMatchObject({ orderId: "pi_1", state: "pending", amountCents: 2499, customerId: "cus_1", merchantOrderRef: "org-1", paymentAttempts: 0 });
    expect(await client.chargeSavedMethod({ orderId: "pi_1", paymentMethodId: "pm_card" })).toEqual({ state: "completed" });
    const confirm = calls.find((c) => c.url.endsWith("/confirm"))!;
    expect(confirm.form).toMatchObject({ payment_method: "pm_card", off_session: "true" });
    // Moyen SEPA : le PaymentIntent l'accepte avant la confirmation.
    await client.chargeSavedMethod({ orderId: "pi_1", paymentMethodId: "pm_sepa" });
    expect(calls.some((c) => c.url.endsWith("/v1/payment_intents/pi_1") && c.method === "POST" && c.form["payment_method_types[0]"] === "sepa_debit")).toBe(true);
    decline = true;
    expect(await client.chargeSavedMethod({ orderId: "pi_1", paymentMethodId: "pm_card" })).toEqual({ state: "failed" });
  });

  it("lit une page de paiement : autorisation posée (carte utilisée), payée, expirée ; annule l'autorisation", async () => {
    let session: Record<string, unknown> = { id: "cs_1", status: "complete", payment_status: "unpaid", customer: "cus_1", client_reference_id: "org-1", payment_intent: { id: "pi_9", status: "requires_capture", amount: 100, currency: "eur", payment_method: "pm_1", latest_charge: "ch_1" } };
    const { calls, fetchImpl } = fakeFetch((req) => {
      if (req.url.includes("/v1/checkout/sessions/cs_1/expire")) return { status: 200, body: { id: "cs_1", status: "expired" } };
      if (req.url.includes("/v1/checkout/sessions/cs_1")) return { status: 200, body: session };
      if (req.url.endsWith("/v1/payment_intents/pi_9/cancel")) return { status: 200, body: { id: "pi_9", status: "canceled" } };
      if (req.url.includes("/v1/customers/cus_1/payment_methods")) return { status: 200, body: { data: [{ id: "pm_1", type: "card", created: 1_790_000_000, card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030 } }, { id: "pm_2", type: "sepa_debit", created: 1_780_000_000, sepa_debit: { last4: "3000" } }] } };
      return { status: 404, body: {} };
    });
    const client = new StripeClient({ secretKey: KEY, returnUrl: RETURN, fetchImpl });
    expect(await client.getOrder("cs_1")).toMatchObject({ orderId: "cs_1", state: "authorised", paymentMethodId: "pm_1", customerId: "cus_1", paymentAttempts: 1, merchantOrderRef: "org-1" });
    expect(calls[0]!.url).toContain("expand%5B0%5D=payment_intent");
    expect(await client.cancelOrder("cs_1")).toEqual({ state: "cancelled" });
    const methods = await client.listMerchantPaymentMethods("cus_1");
    expect(methods[0]).toMatchObject({ id: "pm_1", type: "card", brand: "visa", last4: "4242", expiryMonth: 12, expiryYear: 2030 });
    expect(methods[1]).toMatchObject({ id: "pm_2", type: "other", brand: "sepa_debit", last4: "3000" });
    session = { id: "cs_1", status: "open", payment_status: "unpaid", payment_intent: null };
    expect((await client.getOrder("cs_1")).state).toBe("pending");
    expect(await client.cancelOrder("cs_1")).toEqual({ state: "cancelled" });
    session = { id: "cs_1", status: "expired", payment_intent: null };
    expect((await client.getOrder("cs_1")).state).toBe("cancelled");
  });

  it("erreurs : 5xx et 429 à retenter, 4xx définitive, réseau à retenter", async () => {
    const mk = (status: number) => new StripeClient({ secretKey: KEY, returnUrl: RETURN, fetchImpl: fakeFetch(() => ({ status, body: { error: { code: "x", message: "m" } } })).fetchImpl });
    await expect(mk(500).getOrder("pi_1")).rejects.toMatchObject({ retryable: true });
    await expect(mk(429).getOrder("pi_1")).rejects.toMatchObject({ retryable: true });
    await expect(mk(404).getOrder("pi_1")).rejects.toMatchObject({ retryable: false, status: 404 });
    const down = new StripeClient({ secretKey: KEY, returnUrl: RETURN, fetchImpl: async () => { throw new TypeError("fetch failed"); } });
    await expect(down.getOrder("pi_1")).rejects.toBeInstanceOf(PaymentApiError);
  });
});

describe("Stripe : webhooks et utilitaires", () => {
  const now = new Date("2026-12-01T10:00:00Z");
  const t = Math.floor(now.getTime() / 1000);
  const sign = (body: string, ts = t, secret = WHSEC) => ({ "stripe-signature": `t=${ts},v1=${computeStripeSignature(secret, ts, body)}` });
  const event = (type: string, object: Record<string, unknown>) => JSON.stringify({ id: "evt_1", type, data: { object } });

  it("vérifie la signature et traduit les événements", () => {
    const body = event("checkout.session.completed", { id: "cs_1", object: "checkout.session", payment_status: "paid", client_reference_id: "org-1" });
    expect(verifyStripeWebhook(body, sign(body), WHSEC, now)).toEqual({ ok: true, event: "ORDER_COMPLETED", orderId: "cs_1", merchantOrderRef: "org-1" });
    const auth = event("checkout.session.completed", { id: "cs_2", payment_status: "unpaid" });
    expect(verifyStripeWebhook(auth, sign(auth), WHSEC, now)).toMatchObject({ ok: true, event: "ORDER_AUTHORISED", orderId: "cs_2" });
    const failed = event("payment_intent.payment_failed", { id: "pi_1", metadata: { orgId: "org-2" } });
    expect(verifyStripeWebhook(failed, sign(failed), WHSEC, now)).toMatchObject({ ok: true, event: "ORDER_PAYMENT_FAILED", orderId: "pi_1", merchantOrderRef: "org-2" });
  });

  it("refuse : sans secret, signature fausse, rejeu ; accuse sans effet un événement inutile", () => {
    const body = event("payment_intent.succeeded", { id: "pi_1" });
    expect(verifyStripeWebhook(body, sign(body), null, now)).toMatchObject({ ok: false });
    expect(verifyStripeWebhook(body, sign(body, t, "whsec_autre"), WHSEC, now)).toMatchObject({ ok: false, reason: "Signature invalide" });
    expect(verifyStripeWebhook(body, sign(body, t - 600), WHSEC, now)).toMatchObject({ ok: false, reason: expect.stringMatching(/tolérance/) });
    expect(verifyStripeWebhook(body + " ", sign(body), WHSEC, now)).toMatchObject({ ok: false, reason: "Signature invalide" });
    expect(verifyStripeWebhook(body, {}, WHSEC, now)).toMatchObject({ ok: false });
    const other = event("customer.updated", { id: "cus_1" });
    expect(verifyStripeWebhook(other, sign(other), WHSEC, now)).toMatchObject({ ok: false, acknowledge: true });
  });

  it("utilitaires : encodage, en-tête, états, moyens proposés", () => {
    expect(stripeFormEncode({ a: 1, b: { c: "x y", d: [1, 2] }, e: undefined })).toBe("a=1&b%5Bc%5D=x%20y&b%5Bd%5D%5B0%5D=1&b%5Bd%5D%5B1%5D=2");
    expect(parseStripeSignatureHeader("t=12,v1=" + "a".repeat(64) + ",v0=zz")).toEqual({ timestamp: "12", signatures: ["a".repeat(64)] });
    expect(normalizeIntentState("requires_payment_method", true)).toBe("failed");
    expect(normalizeIntentState("requires_capture")).toBe("authorised");
    expect(mapStripeEvent("checkout.session.expired", {})).toBe("ORDER_CANCELLED");
    expect(checkoutPaymentMethodTypes(undefined, "automatic")).toBeNull();
    expect(checkoutPaymentMethodTypes(["sepa_debit"], "manual")).toEqual(["card"]);
    expect(checkoutPaymentMethodTypes(["sepa_debit", "card", "inconnu"], "automatic")).toEqual(["sepa_debit", "card"]);
  });
});
