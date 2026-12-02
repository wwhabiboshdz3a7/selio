import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAIService } from "@selio/ai";
import { Db, MIGRATIONS_DIR, SecretBox, createPool, repos, runMigrations, type PgPool } from "@selio/db";
import type { EmailMessage } from "@selio/email";
import { AppError, type OrgContext, type Services } from "../context";
import { ADVISOR_MAX_PER_HOUR, adminListAdvisorRequests, adminSetAdvisorHandled, requestAdvisor } from "./help";

/**
 * « Parler à un conseiller », sur une base dédiée selio_test_core_advisor (créée si besoin) : demande enregistrée,
 * email à l'équipe (SUPPORT_EMAILS) avec le nom et l'adresse du client, limite par heure, lecture et suivi par
 * Selio Admin seulement. Ignoré si PostgreSQL n'est pas joignable.
 */
const OWNER_URL = process.env.TEST_CORE_ADVISOR_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_core_advisor";
const APP_URL = process.env.TEST_CORE_ADVISOR_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_core_advisor";

let available = true;
let owner: PgPool;
let services: Services;
const clock = new Date("2026-12-02T10:00:00.000Z");
const sent: EmailMessage[] = [];
let seq = 0;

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

beforeAll(async () => {
  try {
    await ensureDatabase();
    owner = createPool(OWNER_URL, { max: 2 });
    await runMigrations(owner, MIGRATIONS_DIR);
    await owner.query("truncate users, organizations, advisor_requests cascade");
  } catch {
    available = false;
    return;
  }
  services = {
    db: new Db(createPool(APP_URL, { max: 4 })),
    ai: createAIService({ env: { AI_PROVIDER: "mock" }, allowFallback: false }),
    secrets: new SecretBox(SecretBox.generateKey()),
    now: () => new Date(clock),
    allowAiFallback: false,
    version: "test",
    config: {},
    email: { send: async (m: EmailMessage) => { sent.push(m); return { id: `m${sent.length}` }; } },
    support: { emails: ["equipe@selio.test"], adminUrl: "https://admin.selio.test/" },
  } as Services;
});

afterAll(async () => {
  await services?.db.close();
  await owner?.end();
});

async function client(): Promise<OrgContext> {
  const n = ++seq;
  const ids = await services.db.withGlobal(async (tx) => {
    const o = await repos.orgs.create(tx, { name: `Boutique ${n}`, slug: `boutique-conseil-${n}`, settings: {} });
    const u = await repos.users.create(tx, { email: `cliente${n}@conseil.test`, displayName: `Cliente ${n}`, passwordHash: "x", passwordSalt: "y" });
    await repos.memberships.create(tx, { orgId: o.id, userId: u.id, role: "owner" });
    return { orgId: o.id, userId: u.id };
  });
  return { services, ...ids, role: "owner", isOperator: false, ip: null };
}

async function expectStatus(p: Promise<unknown>, status: number): Promise<void> {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).status).toBe(status);
}

describe("parler à un conseiller", () => {
  it("demande enregistrée, email à l'équipe avec le nom et l'adresse du client, suivi dans Selio Admin", async () => {
    if (!available) return;
    const ctx = await client();
    sent.length = 0;
    const res = await requestAdvisor(ctx, { message: "  Mon extension ne publie pas mes annonces  ", page: "/app/accounts" });
    expect(res.notified).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("equipe@selio.test");
    expect(sent[0]!.subject).toContain("demande un conseiller");
    expect(sent[0]!.text).toContain("Mon extension ne publie pas mes annonces");
    expect(sent[0]!.text).toContain(`cliente${seq}@conseil.test`);
    expect(sent[0]!.text).toContain("https://admin.selio.test/admin/conseiller");

    // Client : pas d'accès à la liste. Opérateur : la demande, puis traitée.
    await expectStatus(adminListAdvisorRequests(ctx), 403);
    const op: OrgContext = { ...ctx, isOperator: true, operatorRole: "business" };
    const open = await adminListAdvisorRequests(op, { open: true });
    expect(open[0]).toMatchObject({ id: res.id, message: "Mon extension ne publie pas mes annonces", page: "/app/accounts", notified: true, orgName: `Boutique ${seq}`, handledAt: null });
    const done = await adminSetAdvisorHandled(op, res.id, true);
    expect(done.handledAt).not.toBeNull();
    expect((await adminListAdvisorRequests(op, { open: true })).some((r) => r.id === res.id)).toBe(false);
  });

  it("sans email configuré : la demande reste enregistrée ; message vide refusé ; limite par heure", async () => {
    if (!available) return;
    const ctx = await client();
    const quiet: OrgContext = { ...ctx, services: { ...services, email: { delivers: false, send: async () => ({ id: "noop" }) } } as Services };
    sent.length = 0;
    const res = await requestAdvisor(quiet, { message: "Bonjour, une question" });
    expect(res.notified).toBe(false);
    expect(sent).toHaveLength(0);
    await expectStatus(requestAdvisor(ctx, { message: "  " }), 400);
    for (let i = 1; i < ADVISOR_MAX_PER_HOUR; i++) await requestAdvisor(quiet, { message: `Demande numéro ${i}` });
    await expectStatus(requestAdvisor(quiet, { message: "Une de trop" }), 429);
  });
});
