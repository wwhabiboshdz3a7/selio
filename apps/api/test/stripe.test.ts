import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, runMigrations, MIGRATIONS_DIR, SecretBox, repos, type PgPool } from "@selio/db";
import { StripeClient, computeStripeSignature } from "@selio/connectors";
import { billing } from "@selio/core";
import { loadEnv } from "../src/config";
import { buildServer, type BuiltServer } from "../src/server";

/**
 * Parcours Stripe de bout en bout, sur un Stripe SIMULÉ (client Stripe réel, `fetch` injecté) : capacités, réglage
 * des moyens de paiement dans Selio Admin, page de paiement hébergée pendant l'essai (vérification de carte),
 * webhook signé (carte enregistrée, autorisation annulée, rejeu, mauvais secret, événement sans effet), code promo
 * appliqué au débit de fin d'essai, facture SEL-… « via Stripe ». Base dédiée selio_test_api_stripe (créée si
 * besoin). Ignoré si PostgreSQL n'est pas joignable.
 */
const OWNER_URL = process.env.TEST_API_STRIPE_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_api_stripe";
const APP_URL = process.env.TEST_API_STRIPE_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_api_stripe";
const ENCRYPTION_KEY = SecretBox.generateKey();
const STRIPE_KEY = "sk_test_selioplaceholder0123";
const WHSEC = "whsec_selio_test_secret";
const TECH = "ibrahim@stripe.test";

let available = true;
let owner: PgPool;
let built: BuiltServer;
let clock = new Date("2026-12-01T10:00:00.000Z");
const cookies: Record<string, string> = {};
const orgs: Record<string, string> = {};

/** Stripe simulé : sessions, PaymentIntents et moyens de paiement en mémoire ; chaque appel est enregistré. */
interface StripeCall { method: string; path: string; form: Record<string, string> }
const stripeCalls: StripeCall[] = [];
const sessions = new Map<string, { id: string; status: string; payment_status: string; customer: string; client_reference_id: string; amount_total: number; url: string; capture: string; payment_intent: string | null }>();
const intents = new Map<string, { id: string; status: string; amount: number; currency: string; customer: string | null; payment_method: string | null; latest_charge: string | null; metadata: Record<string, string> }>();
let seq = 0;
const fakeStripe: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const form: Record<string, string> = {};
  if (typeof init?.body === "string") for (const [k, v] of new URLSearchParams(init.body)) form[k] = v;
  const method = init?.method ?? "GET";
  stripeCalls.push({ method, path: url.pathname, form });
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const p = url.pathname;
  if (method === "POST" && p === "/v1/customers") return ok({ id: "cus_T1" });
  if (method === "POST" && p === "/v1/checkout/sessions") {
    const id = `cs_test_${++seq}`;
    const s = { id, status: "open", payment_status: "unpaid", customer: form.customer!, client_reference_id: form.client_reference_id!, amount_total: Number(form["line_items[0][price_data][unit_amount]"]), url: `https://checkout.stripe.com/c/pay/${id}`, capture: form["payment_intent_data[capture_method]"]!, payment_intent: null };
    sessions.set(id, s);
    return ok(s);
  }
  const sessionMatch = /^\/v1\/checkout\/sessions\/([^/]+)$/.exec(p);
  if (method === "GET" && sessionMatch) {
    const s = sessions.get(sessionMatch[1]!)!;
    return ok({ ...s, payment_intent: s.payment_intent ? intents.get(s.payment_intent) : null });
  }
  if (method === "GET" && p === "/v1/customers/cus_T1/payment_methods") return ok({ data: [{ id: "pm_card_T1", type: "card", created: 1_795_000_000, card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2031 } }] });
  if (method === "GET" && p.startsWith("/v1/payment_methods/")) return ok({ id: p.split("/").pop(), type: "card" });
  if (method === "POST" && p === "/v1/payment_intents") {
    const id = `pi_renew_${++seq}`;
    const meta: Record<string, string> = {};
    for (const [k, v] of Object.entries(form)) if (k.startsWith("metadata[")) meta[k.slice(9, -1)] = v;
    intents.set(id, { id, status: "requires_payment_method", amount: Number(form.amount), currency: form.currency!, customer: form.customer ?? null, payment_method: null, latest_charge: null, metadata: meta });
    return ok(intents.get(id));
  }
  const confirm = /^\/v1\/payment_intents\/([^/]+)\/confirm$/.exec(p);
  if (method === "POST" && confirm) {
    const pi = intents.get(confirm[1]!)!;
    Object.assign(pi, { status: "succeeded", payment_method: form.payment_method, latest_charge: "ch_1" });
    return ok(pi);
  }
  const cancel = /^\/v1\/payment_intents\/([^/]+)\/cancel$/.exec(p);
  if (method === "POST" && cancel) {
    const pi = intents.get(cancel[1]!)!;
    pi.status = "canceled";
    return ok(pi);
  }
  const getPi = /^\/v1\/payment_intents\/([^/]+)$/.exec(p);
  if (getPi) return ok(intents.get(getPi[1]!));
  return new Response(JSON.stringify({ error: { code: "resource_missing", message: `inconnu : ${method} ${p}` } }), { status: 404 });
};

/** Le client a validé la page Stripe : autorisation posée (capture manuelle) avec la carte pm_card_T1. */
function completeSessionOnStripe(id: string) {
  const s = sessions.get(id)!;
  const piId = `pi_cs_${++seq}`;
  intents.set(piId, { id: piId, status: s.capture === "manual" ? "requires_capture" : "succeeded", amount: s.amount_total, currency: "eur", customer: s.customer, payment_method: "pm_card_T1", latest_charge: "ch_cs", metadata: {} });
  Object.assign(s, { status: "complete", payment_status: s.capture === "manual" ? "unpaid" : "paid", payment_intent: piId });
  return s;
}

function signed(body: string, secret = WHSEC) {
  const t = Math.floor(clock.getTime() / 1000);
  return { "stripe-signature": `t=${t},v1=${computeStripeSignature(secret, t, body)}`, "content-type": "application/json" };
}
const webhook = (body: string, headers: Record<string, string>, provider = "stripe") => built.app.inject({ method: "POST", url: `/api/billing/webhook/${provider}`, headers, payload: body });

async function ensureDatabase(): Promise<void> {
  const url = new URL(OWNER_URL);
  const dbName = url.pathname.replace(/^\//, "");
  url.pathname = "/postgres";
  const admin = createPool(url.toString(), { max: 1 });
  try {
    const exists = await admin.query("select 1 from pg_database where datname = $1", [dbName]);
    if (exists.rowCount === 0) await admin.query(`create database "${dbName.replace(/"/g, "")}"`);
  } finally {
    await admin.end();
  }
}

const call = async (who: string, method: "GET" | "POST" | "PATCH", url: string, payload?: unknown) => {
  const r = await built.app.inject({ method, url, headers: { cookie: cookies[who] ?? "" }, ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}) });
  return { status: r.statusCode, text: r.body, json: r.body ? JSON.parse(r.body) : null };
};

async function register(who: string, email: string) {
  const r = await built.app.inject({ method: "POST", url: "/api/auth/register", payload: { email, password: "motdepasse-S1", displayName: who, orgName: `Boutique ${who}` } });
  expect(r.statusCode, r.body).toBe(201);
  const raw = r.headers["set-cookie"];
  cookies[who] = String((Array.isArray(raw) ? raw[0] : raw) ?? "").split(";")[0] ?? "";
  orgs[who] = JSON.parse(r.body).org.id;
}

beforeAll(async () => {
  try {
    await ensureDatabase();
    owner = createPool(OWNER_URL, { max: 1 });
    await runMigrations(owner, MIGRATIONS_DIR);
    await owner.query("truncate users, organizations, payment_events, rate_limits, payment_settings cascade");
  } catch {
    available = false;
    return;
  }
  const env = loadEnv({ DATABASE_URL: APP_URL, SECRETS_ENCRYPTION_KEY: ENCRYPTION_KEY, NODE_ENV: "test", LOG_LEVEL: "error", AI_PROVIDER: "mock", ALLOW_AI_FALLBACK: "false", OPERATOR_EMAILS: TECH, PUBLIC_WEB_URL: "https://app.selio.test", PAYMENT_MODE: "stripe", STRIPE_SECRET_KEY: STRIPE_KEY, STRIPE_WEBHOOK_SECRET: WHSEC });
  const payments = new StripeClient({ secretKey: STRIPE_KEY, webhookSecret: WHSEC, returnUrl: "https://app.selio.test/app/settings/billing", fetchImpl: fakeStripe });
  built = await buildServer(env, { now: () => clock, payments }, { priceModelRefreshMs: 0 });
  await built.app.ready();
  await register("tech", TECH);
  await register("cliente", "cliente@stripe.test");
});

afterAll(async () => {
  if (built) await built.app.close();
  await owner?.end();
});

describe("Stripe : configuration et moyens de paiement", () => {
  it("le serveur annonce Stripe en mode test ; l'équipe Selio règle les moyens proposés, pas les clients", async () => {
    if (!available) return;
    const caps = await call("cliente", "GET", "/api/capabilities");
    expect(caps.json).toMatchObject({ payment: "stripe", paymentSandbox: true });
    expect(caps.text).not.toContain(STRIPE_KEY);
    expect((await call("tech", "GET", "/api/admin/payment-methods")).json).toMatchObject({ enabled: ["card"], provider: "stripe", updatedAt: null });
    expect((await call("cliente", "GET", "/api/admin/payment-methods")).status).toBe(403);
    expect((await call("cliente", "PATCH", "/api/admin/payment-methods", { enabled: ["card", "paypal"] })).status).toBe(403);
    expect((await call("tech", "PATCH", "/api/admin/payment-methods", { enabled: [] })).status).toBe(400);
    expect((await call("tech", "PATCH", "/api/admin/payment-methods", { enabled: ["bitcoin"] })).status).toBe(400);
    const saved = await call("tech", "PATCH", "/api/admin/payment-methods", { enabled: ["sepa_debit", "card", "paypal"] });
    expect(saved.status, saved.text).toBe(200);
    expect(saved.json).toMatchObject({ enabled: ["card", "paypal", "sepa_debit"], provider: "stripe", updatedAt: expect.any(String) });
  });
});

describe("Stripe : carte enregistrée pendant l'essai, puis débit de fin d'essai avec un code promo", () => {
  let sessionId = "";

  it("la page de paiement Stripe vérifie la carte (1 € autorisé, jamais débité), avec les moyens réglés", async () => {
    if (!available) return;
    const sub = await call("cliente", "GET", "/api/billing/subscription");
    expect(sub.json).toMatchObject({ status: "trialing" });
    const r = await call("cliente", "POST", "/api/billing/checkout", { plan: "pro" });
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ provider: "stripe", captureMode: "manual", amountCents: 100, mode: "sandbox", simulated: false });
    expect(r.json.checkoutUrl).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    expect(r.json.orderToken).toBe(r.json.checkoutUrl);
    expect(r.json.message).toMatch(/mode test Stripe/);
    sessionId = r.json.orderId;
    const created = stripeCalls.find((c) => c.path === "/v1/checkout/sessions")!;
    expect(created.form).toMatchObject({ customer: "cus_T1", "payment_intent_data[capture_method]": "manual", "payment_intent_data[setup_future_usage]": "off_session", "payment_method_types[0]": "card", "payment_method_types[1]": "paypal", client_reference_id: orgs.cliente });
    // Pas de prélèvement SEPA pour une simple vérification (pas d'autorisation sans débit).
    expect(created.form["payment_method_types[2]"]).toBeUndefined();
    expect(created.form.success_url).toBe("https://app.selio.test/app/settings/billing?paiement=ok&session={CHECKOUT_SESSION_ID}");
    const stored = await built.services.db.withOrg(orgs.cliente!, (tx) => repos.subscriptions.get(tx));
    expect(stored).toMatchObject({ stripeCustomerId: "cus_T1", pendingPlan: "pro", cardOnFile: false });
  });

  it("webhook : signature fausse refusée, route Revolut refusée, événement inutile accusé ; puis carte enregistrée et autorisation annulée, une seule fois", async () => {
    if (!available) return;
    const s = completeSessionOnStripe(sessionId);
    const body = JSON.stringify({ id: "evt_1", type: "checkout.session.completed", data: { object: { id: s.id, object: "checkout.session", payment_status: s.payment_status, client_reference_id: s.client_reference_id } } });
    expect((await webhook(body, signed(body, "whsec_autre"))).statusCode).toBe(400);
    expect((await webhook(body, { "content-type": "application/json" })).statusCode).toBe(400);
    expect((await webhook(body, signed(body), "revolut")).statusCode).toBe(409);
    const other = JSON.stringify({ id: "evt_0", type: "customer.updated", data: { object: { id: "cus_T1" } } });
    const ack = await webhook(other, signed(other));
    expect(ack.statusCode).toBe(200);
    expect(JSON.parse(ack.body)).toMatchObject({ ignored: true, handled: false });

    const first = await webhook(body, signed(body));
    expect(first.statusCode, first.body).toBe(200);
    expect(JSON.parse(first.body)).toMatchObject({ handled: true, event: "ORDER_AUTHORISED", orderId: sessionId });
    expect(stripeCalls.some((c) => c.method === "POST" && /^\/v1\/payment_intents\/pi_cs_\d+\/cancel$/.test(c.path))).toBe(true);
    const sub = await call("cliente", "GET", "/api/billing/subscription");
    expect(sub.json).toMatchObject({ provider: "stripe", cardOnFile: true, paymentMethodId: "pm_card_T1", status: "trialing", pendingPlan: "pro", testMode: true });
    const replay = await webhook(body, signed(body));
    expect(JSON.parse(replay.body)).toMatchObject({ duplicate: true });
  });

  it("fin d'essai : le code promo est déduit du montant envoyé à Stripe, débit hors session, facture SEL-… « via Stripe »", async () => {
    if (!available) return;
    const offer = await call("tech", "POST", "/api/admin/offers", { name: "Lancement Stripe", code: "STRIPE20", discountPercent: 20, plans: ["pro"], durationMonths: 3 });
    expect(offer.status, offer.text).toBe(201);
    const applied = await call("cliente", "POST", "/api/billing/offer", { code: "stripe20" });
    expect(applied.status, applied.text).toBe(200);

    const sub = await built.services.db.withOrg(orgs.cliente!, (tx) => repos.subscriptions.get(tx));
    clock = new Date(new Date(sub!.currentPeriodEnd!).getTime() + 3_600_000);
    const outcome = await billing.processSubscriptionRenewal(built.services, orgs.cliente!);
    expect(outcome).toMatchObject({ action: "renewed", invoiceNumber: expect.stringMatching(/^SEL-\d{4}-\d{6}$/) });
    const created = stripeCalls.filter((c) => c.method === "POST" && c.path === "/v1/payment_intents").at(-1)!;
    expect(created.form).toMatchObject({ amount: "1999", currency: "eur", customer: "cus_T1", "metadata[kind]": "renewal" });
    const confirm = stripeCalls.filter((c) => c.path.endsWith("/confirm")).at(-1)!;
    expect(confirm.form).toMatchObject({ payment_method: "pm_card_T1", off_session: "true" });

    const after = await call("cliente", "GET", "/api/billing/subscription");
    expect(after.json).toMatchObject({ status: "active", plan: "pro", provider: "stripe", cardOnFile: true });
    const invoices = await call("cliente", "GET", "/api/billing/invoices");
    expect(invoices.json[0]).toMatchObject({ amountCents: 1999, number: outcome.invoiceNumber });
    const view = await call("cliente", "GET", `/api/billing/invoices/${invoices.json[0].id}`);
    expect(view.json).toMatchObject({ paymentProvider: "stripe" });
    expect(view.json.lines.some((l: { kind?: string; label: string }) => l.kind === "discount" && /STRIPE20/.test(l.label))).toBe(true);
    // Le webhook « payment_intent.succeeded » du même débit, livré ensuite, ne crée pas de seconde facture.
    const piId = confirm.path.split("/")[3]!;
    const late = JSON.stringify({ id: "evt_2", type: "payment_intent.succeeded", data: { object: { id: piId, metadata: { orgId: orgs.cliente } } } });
    expect((await webhook(late, signed(late))).statusCode).toBe(200);
    expect((await call("cliente", "GET", "/api/billing/invoices")).json).toHaveLength(1);
  });
});
