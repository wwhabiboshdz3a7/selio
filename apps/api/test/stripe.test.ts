import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, runMigrations, MIGRATIONS_DIR, SecretBox, repos, type PgPool } from "@selio/db";
import { StripeClient, computeStripeSignature } from "@selio/connectors";
import { BETA_CODE } from "@selio/contracts";
import { billing } from "@selio/core";
import { loadEnv } from "../src/config";
import { buildServer, type BuiltServer } from "../src/server";
import { STRIPE_TEST_KEY, STRIPE_TEST_WEBHOOK_SECRET, createFakeStripe, formObject } from "./fake-stripe";

/**
 * Parcours Stripe de bout en bout, sur un Stripe SIMULÉ (client Stripe réel, `fetch` injecté) : capacités, réglage
 * des moyens de paiement dans Selio Admin, carte enregistrée pendant l'essai SANS AUCUN MONTANT (mode « setup »),
 * webhook signé (rejeu, mauvais secret, événement sans effet), code promo appliqué au débit de fin d'essai, facture
 * SEL-… « via Stripe » ; puis la BÊTA : aucune carte, aucun appel à Stripe pendant le mois, blocage à la fin,
 * paiement du premier mois pour débloquer. Base dédiée selio_test_api_stripe (créée si besoin). Ignoré si
 * PostgreSQL n'est pas joignable.
 */
const OWNER_URL = process.env.TEST_API_STRIPE_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_api_stripe";
const APP_URL = process.env.TEST_API_STRIPE_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_api_stripe";
const ENCRYPTION_KEY = SecretBox.generateKey();
const TECH = "ibrahim@stripe.test";
const DAY = 86_400_000;

let available = true;
let owner: PgPool;
let built: BuiltServer;
let clock = new Date("2026-12-01T10:00:00.000Z");
const cookies: Record<string, string> = {};
const orgs: Record<string, string> = {};
const stripe = createFakeStripe({ customerPrefix: "st" });

function signed(body: string, secret = STRIPE_TEST_WEBHOOK_SECRET) {
  const t = Math.floor(clock.getTime() / 1000);
  return { "stripe-signature": `t=${t},v1=${computeStripeSignature(secret, t, body)}`, "content-type": "application/json" };
}
const rawWebhook = (body: string, headers: Record<string, string>) => built.app.inject({ method: "POST", url: "/api/billing/webhook/stripe", headers, payload: body });
const webhook = (event: Parameters<typeof stripe.webhook>[1], orderId: string, orgId: string) => stripe.webhook(built.app, event, orderId, { orgId, at: clock.getTime() });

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

async function register(who: string, extra: Record<string, unknown> = {}) {
  const r = await built.app.inject({ method: "POST", url: "/api/auth/register", payload: { email: who === "tech" ? TECH : `${who}@stripe.test`, password: "motdepasse-S1", displayName: who, orgName: `Boutique ${who}`, ...extra } });
  expect(r.statusCode, r.body).toBe(201);
  const raw = r.headers["set-cookie"];
  cookies[who] = String((Array.isArray(raw) ? raw[0] : raw) ?? "").split(";")[0] ?? "";
  orgs[who] = JSON.parse(r.body).org.id;
  return JSON.parse(r.body);
}

/** Session de 30 jours : après un grand saut d'horloge, on se reconnecte. */
async function relogin(who: string) {
  const r = await built.app.inject({ method: "POST", url: "/api/auth/login", payload: { email: who === "tech" ? TECH : `${who}@stripe.test`, password: "motdepasse-S1" } });
  expect(r.statusCode, r.body).toBe(200);
  const raw = r.headers["set-cookie"];
  cookies[who] = String((Array.isArray(raw) ? raw[0] : raw) ?? "").split(";")[0] ?? "";
}

beforeAll(async () => {
  try {
    await ensureDatabase();
    owner = createPool(OWNER_URL, { max: 1 });
    await runMigrations(owner, MIGRATIONS_DIR);
    await owner.query("truncate users, organizations, payment_events, rate_limits, payment_settings cascade");
    // Le vidage des comptes emporte les offres (créées par un opérateur) : l'offre bêta de la migration 0024 est remise.
    await owner.query("delete from commercial_offers");
    await owner.query("insert into commercial_offers (name, code, kind, beta_days, discount_percent, plans, duration_months, banner_enabled, active) values ('Bêta Selio', 'BETA2026SELIO', 'beta', 30, 100, array['pro']::text[], 1, false, true)");
  } catch {
    available = false;
    return;
  }
  const env = loadEnv({ DATABASE_URL: APP_URL, SECRETS_ENCRYPTION_KEY: ENCRYPTION_KEY, NODE_ENV: "test", LOG_LEVEL: "error", AI_PROVIDER: "mock", ALLOW_AI_FALLBACK: "false", OPERATOR_EMAILS: TECH, PUBLIC_WEB_URL: "https://app.selio.test", PAYMENT_MODE: "stripe", STRIPE_SECRET_KEY: STRIPE_TEST_KEY, STRIPE_WEBHOOK_SECRET: STRIPE_TEST_WEBHOOK_SECRET, DOUBLE_SUBMIT_WINDOW_MS: "0" });
  const payments = new StripeClient({ secretKey: STRIPE_TEST_KEY, webhookSecret: STRIPE_TEST_WEBHOOK_SECRET, returnUrl: "https://app.selio.test/app/settings/billing", fetchImpl: stripe.fetchImpl });
  built = await buildServer(env, { now: () => clock, payments }, { priceModelRefreshMs: 0 });
  await built.app.ready();
  await register("tech");
  await register("cliente");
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
    expect(caps.text).not.toContain(STRIPE_TEST_KEY);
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

describe("Stripe : carte enregistrée pendant l'essai (0 €), puis débit de fin d'essai avec un code promo", () => {
  let sessionId = "";

  it("la page Stripe enregistre la carte sans rien débiter ni réserver, avec les moyens réglés", async () => {
    if (!available) return;
    expect((await call("cliente", "GET", "/api/billing/subscription")).json).toMatchObject({ status: "trialing" });
    const r = await call("cliente", "POST", "/api/billing/checkout", { plan: "pro" });
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ provider: "stripe", captureMode: "manual", amountCents: 0, mode: "sandbox", simulated: false });
    expect(r.json.checkoutUrl).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    expect(r.json.orderToken).toBe(r.json.checkoutUrl);
    expect(r.json.message).toMatch(/rien n'est débité ni réservé/);
    expect(r.json.message).toMatch(/mode test Stripe/);
    sessionId = r.json.orderId;
    const created = stripe.calls.find((c) => c.url === "/v1/checkout/sessions")!;
    expect(created.body).toMatchObject({ mode: "setup", customer: "cus_st_cliente", "payment_method_types[0]": "card", "payment_method_types[1]": "paypal", "payment_method_types[2]": "sepa_debit", client_reference_id: orgs.cliente });
    expect(Object.keys(created.body).some((k) => k.startsWith("line_items") || k.startsWith("payment_intent_data"))).toBe(false);
    expect(created.body.success_url).toBe("https://app.selio.test/app/settings/billing?paiement=ok&session={CHECKOUT_SESSION_ID}");
    const stored = await built.services.db.withOrg(orgs.cliente!, (tx) => repos.subscriptions.get(tx));
    expect(stored).toMatchObject({ stripeCustomerId: "cus_st_cliente", pendingPlan: "pro", cardOnFile: false });
  });

  it("webhook : signature fausse refusée, événement inutile accusé ; puis carte enregistrée, une seule fois, sans rien annuler", async () => {
    if (!available) return;
    stripe.simulateFormPayment(sessionId, "pm_test_1", "AUTHORISED");
    const body = JSON.stringify({ id: "evt_1", type: "checkout.session.completed", data: { object: { id: sessionId, object: "checkout.session", mode: "setup", payment_status: "no_payment_required", client_reference_id: orgs.cliente } } });
    expect((await rawWebhook(body, signed(body, "whsec_autre"))).statusCode).toBe(400);
    expect((await rawWebhook(body, { "content-type": "application/json" })).statusCode).toBe(400);
    const other = JSON.stringify({ id: "evt_0", type: "customer.updated", data: { object: { id: "cus_st_cliente" } } });
    const ack = await rawWebhook(other, signed(other));
    expect(ack.statusCode).toBe(200);
    expect(JSON.parse(ack.body)).toMatchObject({ ignored: true, handled: false });

    const first = await rawWebhook(body, signed(body));
    expect(first.statusCode, first.body).toBe(200);
    expect(JSON.parse(first.body)).toMatchObject({ handled: true, event: "ORDER_AUTHORISED", orderId: sessionId });
    expect(stripe.calls.some((c) => c.method === "POST" && /\/cancel$/.test(c.url))).toBe(false);
    const sub = await call("cliente", "GET", "/api/billing/subscription");
    expect(sub.json).toMatchObject({ provider: "stripe", cardOnFile: true, paymentMethodId: "pm_test_1", status: "trialing", pendingPlan: "pro", testMode: true });
    expect(JSON.parse((await rawWebhook(body, signed(body))).body)).toMatchObject({ duplicate: true });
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
    const created = stripe.calls.filter((c) => c.method === "POST" && c.url === "/v1/payment_intents").at(-1)!;
    expect(created.body).toMatchObject({ amount: "1999", currency: "eur", customer: "cus_st_cliente" });
    expect(formObject(created.body, "metadata")).toMatchObject({ kind: "renewal" });
    const confirm = stripe.calls.filter((c) => c.url.endsWith("/confirm")).at(-1)!;
    expect(confirm.body).toEqual({ payment_method: "pm_test_1", off_session: "true" });

    expect((await call("cliente", "GET", "/api/billing/subscription")).json).toMatchObject({ status: "active", plan: "pro", provider: "stripe", cardOnFile: true });
    const invoices = await call("cliente", "GET", "/api/billing/invoices");
    expect(invoices.json[0]).toMatchObject({ amountCents: 1999, number: outcome.invoiceNumber });
    const view = await call("cliente", "GET", `/api/billing/invoices/${invoices.json[0].id}`);
    expect(view.json).toMatchObject({ paymentProvider: "stripe" });
    expect(view.json.lines.some((l: { kind?: string; label: string }) => l.kind === "discount" && /STRIPE20/.test(l.label))).toBe(true);
    // Le webhook « payment_intent.succeeded » du même débit, livré ensuite, ne crée pas de seconde facture.
    const piId = confirm.url.split("/")[3]!;
    expect((await webhook("ORDER_COMPLETED", piId, orgs.cliente!)).statusCode).toBe(200);
    expect((await call("cliente", "GET", "/api/billing/invoices")).json).toHaveLength(1);
  });
});

describe("Stripe : la bêta ne demande ni carte ni paiement pendant le mois, puis bloque jusqu'au premier paiement", () => {
  it("pendant la bêta : forfait retenu sans Stripe, changement de carte refusé, aucun appel à Stripe", async () => {
    if (!available) return;
    const before = stripe.calls.length;
    const body = await register("beta", { promoCode: BETA_CODE });
    expect(body.beta).toMatchObject({ state: "running" });
    // Facture « accès bêta » à 0 €, numérotée par Selio, sans passer par Stripe.
    const invoices = (await call("beta", "GET", "/api/billing/invoices")).json;
    expect(invoices).toHaveLength(1);
    expect(invoices[0]).toMatchObject({ amountCents: 0, orderId: null });
    const r = await call("beta", "POST", "/api/billing/checkout", { plan: "agence", cycle: "monthly" });
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ orderToken: null, orderId: null, checkoutUrl: null, amountCents: 0, simulated: false });
    expect(r.json.message).toMatch(/Rien à payer pendant la bêta/);
    expect((await call("beta", "GET", "/api/billing/subscription")).json).toMatchObject({ status: "trialing", pendingPlan: "agence", cardOnFile: false, stripeCustomerId: null });
    const card = await call("beta", "POST", "/api/billing/card");
    expect(card.status).toBe(409);
    expect(card.json.error.message).toMatch(/Rien à payer pendant la bêta/);
    expect(stripe.calls.length).toBe(before);
  });

  it("fin du mois : accès suspendu ; paiement du premier mois sur Stripe ; l'accès reprend", async () => {
    if (!available) return;
    const sub = await built.services.db.withOrg(orgs.beta!, (tx) => repos.subscriptions.get(tx));
    clock = new Date(new Date(sub!.currentPeriodEnd!).getTime() + 3_600_000);
    expect(await billing.processSubscriptionRenewal(built.services, orgs.beta!)).toEqual({ action: "trial_ended", reason: "beta_ended" });
    await relogin("beta");
    expect((await call("beta", "GET", "/api/beta")).json.beta).toMatchObject({ state: "ended", blocked: true });
    expect((await call("beta", "POST", "/api/items", { title: "Veste", listedPriceCents: 2500, status: "in_stock" })).status).toBe(402);

    // Le forfait retenu pendant la bêta : paiement immédiat du premier mois (prix complet) sur la page Stripe.
    const pay = await call("beta", "POST", "/api/billing/checkout", { plan: "agence", cycle: "monthly" });
    expect(pay.status, pay.text).toBe(200);
    expect(pay.json).toMatchObject({ provider: "stripe", captureMode: "automatic", amountCents: 4999 });
    expect(stripe.sessions.get(pay.json.orderId)).toMatchObject({ mode: "payment", amount_total: 4999 });
    stripe.simulateFormPayment(pay.json.orderId, "pm_test_1", "COMPLETED");
    expect(JSON.parse((await webhook("ORDER_COMPLETED", pay.json.orderId, orgs.beta!)).body)).toMatchObject({ handled: true });

    expect((await call("beta", "GET", "/api/billing/subscription")).json).toMatchObject({ status: "active", plan: "agence", provider: "stripe", cardOnFile: true });
    expect((await call("beta", "GET", "/api/beta")).json.beta).toMatchObject({ blocked: false });
    expect((await call("beta", "POST", "/api/items", { title: "Veste", listedPriceCents: 2500, status: "in_stock" })).status).toBeLessThan(300);
    const invoices = (await call("beta", "GET", "/api/billing/invoices")).json;
    expect(invoices.map((i: { amountCents: number }) => i.amountCents).sort()).toEqual([0, 4999]);
    // Mois suivant : débit automatique de la carte enregistrée au premier paiement.
    clock = new Date(clock.getTime() + 31 * DAY);
    expect(await billing.processSubscriptionRenewal(built.services, orgs.beta!)).toMatchObject({ action: "renewed" });
  });
});
