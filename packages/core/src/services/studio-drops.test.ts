import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAIService } from "@selio/ai";
import { Db, MIGRATIONS_DIR, SecretBox, createPool, repos, runMigrations, type PgPool } from "@selio/db";
import { AppError, type OrgContext, type Services } from "../context";
import { createDrop, deleteDrop, dropKeyBelongsToOrg, listDrops, openDrop, purgeExpiredDrops } from "./studio-drops";

/**
 * Dépôt de photos de Studio (téléphone → PC), sur une base dédiée selio_test_core_drops (créée si besoin) :
 * dépôt par le contributeur photos, liste vue par le titulaire (même organisation), isolation entre
 * organisations, clés étrangères refusées, ouverture notée une fois, effacement avec les photos, rétention 7 jours.
 * Ignoré si PostgreSQL n'est pas joignable.
 */
const OWNER_URL = process.env.TEST_CORE_DROPS_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_core_drops";
const APP_URL = process.env.TEST_CORE_DROPS_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_core_drops";

let available = true;
let owner: PgPool;
let services: Services;
let clock = new Date("2026-12-01T09:00:00.000Z");
const deleted: string[] = [];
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
    await owner.query("truncate users, organizations cascade");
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
    studio: { photos: { read: async () => ({ data: new Uint8Array(), contentType: "image/jpeg" }), delete: async (key: string) => void deleted.push(key) } },
  } as Services;
});

afterAll(async () => {
  await services?.db.close();
  await owner?.end();
});

/** Organisation avec son titulaire et un photographe (« contributeur photos ») ; un lecteur seul en plus. */
async function setupOrg(): Promise<{ owner: OrgContext; photographer: OrgContext; viewer: OrgContext }> {
  const n = ++seq;
  const ids = await services.db.withGlobal(async (tx) => {
    const o = await repos.orgs.create(tx, { name: `Dépôt ${n}`, slug: `depot-${n}`, settings: {} });
    const mk = async (who: string, role: "owner" | "photographer" | "viewer") => {
      const u = await repos.users.create(tx, { email: `${who}${n}@depot.test`, displayName: `${who} ${n}`, passwordHash: "x", passwordSalt: "y" });
      await repos.memberships.create(tx, { orgId: o.id, userId: u.id, role });
      return u.id;
    };
    return { orgId: o.id, owner: await mk("ibrahim", "owner"), photo: await mk("elias", "photographer"), viewer: await mk("compta", "viewer") };
  });
  const ctx = (userId: string, role: OrgContext["role"]): OrgContext => ({ services, orgId: ids.orgId, userId, role, isOperator: false, ip: null });
  return { owner: ctx(ids.owner, "owner"), photographer: ctx(ids.photo, "photographer"), viewer: ctx(ids.viewer, "viewer") };
}

const key = (ctx: OrgContext, n: number) => `org/${ctx.orgId}/studio-photo/photo-${n}.jpg`;

async function expectAppError(p: Promise<unknown>, status: number): Promise<AppError> {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).status).toBe(status);
  return err as AppError;
}

describe("dépôt de photos de Studio (téléphone → PC)", () => {
  it("clés : seulement les photos Studio de l'organisation", () => {
    expect(dropKeyBelongsToOrg("org/abc/studio-photo/x-1.jpg", "abc")).toBe(true);
    expect(dropKeyBelongsToOrg("org/abc/item-photo/x-1.jpg", "abc")).toBe(false);
    expect(dropKeyBelongsToOrg("org/zzz/studio-photo/x-1.jpg", "abc")).toBe(false);
    expect(dropKeyBelongsToOrg("org/abc/studio-photo/../x.jpg", "abc")).toBe(false);
  });

  it("le photographe dépose depuis son téléphone, le PC du titulaire retrouve le lot ; autre organisation : rien", async () => {
    if (!available) return;
    const a = await setupOrg();
    const b = await setupOrg();
    const drop = await createDrop(a.photographer, { title: "  Veste Levi's bleue ", note: "Acheté 8 €", keys: [key(a.owner, 1), key(a.owner, 2), key(a.owner, 2)] });
    expect(drop).toMatchObject({ title: "Veste Levi's bleue", note: "Acheté 8 €", photoKeys: [key(a.owner, 1), key(a.owner, 2)], usedAt: null, createdByName: expect.stringMatching(/^elias/) });
    expect(new Date(drop.expiresAt).getTime() - new Date(drop.createdAt).getTime()).toBe(7 * 86_400_000);
    expect((await listDrops(a.owner)).map((d) => d.id)).toEqual([drop.id]);
    expect(await listDrops(b.owner)).toEqual([]);
    // Une clé d'une autre organisation, ou une photo d'article : refusées.
    await expectAppError(createDrop(b.photographer, { title: "Vol", keys: [key(a.owner, 1)] }), 403);
    await expectAppError(createDrop(a.photographer, { title: "Article", keys: [`org/${a.owner.orgId}/item-photo/p.jpg`] }), 400);
    await expectAppError(createDrop(a.photographer, { title: "", keys: [key(a.owner, 3)] }), 400);
    await expectAppError(createDrop(a.photographer, { title: "Trop", keys: Array.from({ length: 13 }, (_, i) => key(a.owner, 10 + i)) }), 400);
    // Lecture seule : ni dépôt, ni liste.
    await expectAppError(createDrop(a.viewer, { title: "Non", keys: [key(a.owner, 4)] }), 403);
    await expectAppError(listDrops(a.viewer), 403);
    // Un autre compte ne peut ni ouvrir ni effacer le lot.
    await expectAppError(openDrop(b.owner, drop.id), 404);
    await expectAppError(deleteDrop(b.owner, drop.id), 404);
  });

  it("ouverture notée une seule fois ; effacement à la main avec les photos", async () => {
    if (!available) return;
    const a = await setupOrg();
    const drop = await createDrop(a.photographer, { title: "Jean 501", keys: [key(a.owner, 1), key(a.owner, 2)] });
    const opened = await openDrop(a.owner, drop.id);
    expect(opened).toMatchObject({ usedBy: a.owner.userId, usedAt: clock.toISOString() });
    clock = new Date(clock.getTime() + 60_000);
    expect((await openDrop(a.photographer, drop.id)).usedBy).toBe(a.owner.userId);
    deleted.length = 0;
    expect(await deleteDrop(a.owner, drop.id)).toEqual({ deleted: true, photosDeleted: 2 });
    expect(deleted).toEqual(drop.photoKeys);
    expect(await listDrops(a.owner)).toEqual([]);
    const audit = await services.db.withOrg(a.owner.orgId, (tx) => repos.audit.list(tx, 20));
    expect(audit.map((x) => x.action)).toEqual(expect.arrayContaining(["studio.drop_created", "studio.drop_opened", "studio.drop_deleted"]));
    expect(audit.filter((x) => x.action === "studio.drop_opened")).toHaveLength(1);
  });

  it("temporaire : au bout de 7 jours, le lot disparaît de la liste puis la rétention l'efface avec ses photos", async () => {
    if (!available) return;
    const a = await setupOrg();
    const old = await createDrop(a.photographer, { title: "Ancien", keys: [key(a.owner, 1)] });
    clock = new Date(clock.getTime() + 3 * 86_400_000);
    const recent = await createDrop(a.photographer, { title: "Récent", keys: [key(a.owner, 2)] });
    clock = new Date(clock.getTime() + 4 * 86_400_000 + 1000);
    expect((await listDrops(a.owner)).map((d) => d.id)).toEqual([recent.id]);
    await expectAppError(openDrop(a.owner, old.id), 404);
    deleted.length = 0;
    expect(await purgeExpiredDrops(services, a.owner.orgId)).toEqual({ drops: 1, objectsDeleted: 1, objectsFailed: 0 });
    expect(deleted).toEqual([key(a.owner, 1)]);
    expect(await purgeExpiredDrops(services, a.owner.orgId)).toEqual({ drops: 0, objectsDeleted: 0, objectsFailed: 0 });
  });
});
