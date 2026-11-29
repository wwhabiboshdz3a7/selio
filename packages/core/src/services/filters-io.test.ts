import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { createAIService } from "@selio/ai";
import { quotasForPlan, type Plan } from "@selio/contracts";
import { Db, MIGRATIONS_DIR, SecretBox, createPool, repos, runMigrations, type PgPool } from "@selio/db";
import type { OrgContext, Services } from "../context";
import * as filtersIo from "./filters-io";
import * as migration from "./migration";
import * as radar from "./radar";
import * as track from "./track";

/**
 * Export / import des filtres, actions groupées et archive ZIP de migration, sur PostgreSQL (base DÉDIÉE
 * selio_test_core_filters, créée si besoin, RLS forcée pour selio_app). Aucune page de Vinted lue, aucun
 * fichier écrit : les archives sont fabriquées en mémoire. Ignoré si la base n'est pas joignable.
 */
const OWNER_URL = process.env.TEST_CORE_FILTERS_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_core_filters";
const APP_URL = process.env.TEST_CORE_FILTERS_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_core_filters";

let available = true;
let owner: PgPool;
let services: Services;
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
    await owner.query("truncate users, organizations, payment_events, rate_limits cascade");
    await owner.query("truncate track_filter_reads");
  } catch {
    available = false;
    return;
  }
  services = { db: new Db(createPool(APP_URL, { max: 4 })), ai: createAIService({ env: { AI_PROVIDER: "mock" }, allowFallback: false }), secrets: new SecretBox(SecretBox.generateKey()), now: () => new Date("2026-11-28T10:00:00.000Z"), allowAiFallback: false, version: "test", config: {} };
});

afterAll(async () => {
  await services?.db.close();
  await owner?.end();
});

async function setupOrg(plan: Plan = "agence", role: OrgContext["role"] = "owner"): Promise<OrgContext> {
  const n = ++seq;
  const ids = await services.db.withGlobal(async (tx) => {
    const u = await repos.users.create(tx, { email: `filtres${n}@test.local`, displayName: `Owner ${n}`, passwordHash: "x", passwordSalt: "y" });
    const o = await repos.orgs.create(tx, { name: `Org Filtres ${n}`, slug: `org-filtres-${n}`, settings: {} });
    await repos.memberships.create(tx, { orgId: o.id, userId: u.id, role: "owner" });
    return { userId: u.id, orgId: o.id };
  });
  await services.db.withOrg(ids.orgId, (tx) => repos.subscriptions.upsert(tx, { plan, status: "active", quotas: quotasForPlan(plan) }));
  return { services, orgId: ids.orgId, userId: ids.userId, role, isOperator: false, ip: "203.0.113.9" };
}

const status = async (fn: () => Promise<unknown>) => Promise.resolve().then(fn).then(() => 200, (e: { status?: number }) => e.status ?? 500);
const auditOf = async (ctx: OrgContext) => (await owner.query("select action, meta from audit_logs where org_id = $1 order by created_at", [ctx.orgId])).rows as { action: string; meta: Record<string, unknown> }[];
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");

describe("Export / import des filtres de Selio Bot et de Selio Track", () => {
  it("export JSON complet → réimport dans une autre organisation, sans identifiant ni compte Achat ni activation de l'achat automatique", async () => {
    if (!available) return;
    const a = await setupOrg("agence");
    await radar.createSearch(a, { name: "Levi's 501", criteria: { brands: ["Levi's"], keywords: ["501"], sizes: ["W32"], maxPriceCents: 3000 }, targetMarginRate: 0.35 });
    await radar.createSearch(a, { name: "=Formule", criteria: { keywords: ["robe"] }, enabled: false });
    await track.createFilter(a, { name: "Track Carhartt", criteria: { brands: ["Carhartt"] } });
    await radar.updateRadarSettings(a, { radar: { alertMinScore: 82 }, autoBuy: { threshold: 91, dailyCapCents: 9000 } });
    const json = await filtersIo.exportFilters(a, { scope: "all", format: "json" });
    expect(json.fileName).toMatch(/^selio-filtres-2026-11-28\.json$/);
    expect(json.body).not.toMatch(/"id"|orgId|connectionId|priority/);
    const csv = await filtersIo.exportFilters(a, { scope: "bot", format: "csv" });
    expect(csv.body).toContain("'=Formule");
    expect(csv.body).toContain("https://www.vinted.fr/catalog?search_text=501+Levi%27s");

    const b = await setupOrg("agence");
    const preview = await filtersIo.previewImport(b, { fileName: json.fileName, content: json.body });
    expect(preview).toMatchObject({ format: "selio", counts: { total: 3, ready: 3, bot: 2, track: 1 }, settings: { found: true } });
    expect(preview.settings.fields).toContain("Achat automatique : note minimale");
    expect(await services.db.withOrg(b.orgId, (tx) => repos.searches.list(tx))).toHaveLength(0);
    const res = await filtersIo.importFilters(b, { fileName: json.fileName, content: json.body, applySettings: true });
    expect(res.created).toEqual({ bot: 2, track: 1 });
    const searches = await services.db.withOrg(b.orgId, (tx) => repos.searches.list(tx));
    expect(searches.find((s) => s.name === "Levi's 501")).toMatchObject({ criteria: { brands: ["Levi's"], sizes: ["W32"], maxPriceCents: 3000 }, targetMarginRate: 0.35, priority: false, connectionId: null });
    const org = await services.db.withOrg(b.orgId, (tx) => repos.orgs.byId(tx, b.orgId));
    expect(org.settings.radar.alertMinScore).toBe(82);
    expect(org.settings.autoBuy).toMatchObject({ threshold: 91, dailyCapCents: 9000, enabled: false });
    expect((await auditOf(b)).map((x) => x.action)).toContain("filters.imported");
    // Réimport dans la même organisation : tout est doublon, rien n'est créé.
    const again = await filtersIo.previewImport(b, { content: json.body });
    expect(again.counts).toMatchObject({ ready: 0, duplicates: 3 });
    expect(await status(() => filtersIo.importFilters(b, { content: json.body }))).toBe(400);
    // RLS : l'organisation A n'a rien reçu de B, et inversement.
    expect(await services.db.withOrg(a.orgId, (tx) => repos.searches.list(tx))).toHaveLength(2);
  });

  it("Track : la limite de l'offre est respectée (Pro, 5 filtres), message clair ; Starter : Track non compris", async () => {
    if (!available) return;
    const pro = await setupOrg("pro");
    const csv = "cible;mots_cles\n" + Array.from({ length: 7 }, (_, i) => `track;pull ${i}`).join("\n");
    const preview = await filtersIo.previewImport(pro, { content: csv });
    expect(preview.counts).toMatchObject({ ready: 5, overQuota: 2 });
    expect(preview.track).toMatchObject({ available: true, quota: 5, remaining: 5, plan: "pro" });
    expect(preview.rows[6]!.errors[0]).toMatch(/Limite de votre offre atteinte \(Pro : 5 filtres Track suivis\).*Agence en suit 25/);
    const res = await filtersIo.importFilters(pro, { content: csv });
    expect(res.created.track).toBe(5);
    expect(res.skipped.overQuota).toBe(2);
    expect(res.messages[0]).toMatch(/2 filtre\(s\) Track non importé/);
    const starter = await setupOrg("starter");
    const p2 = await filtersIo.previewImport(starter, { content: csv });
    expect(p2.counts.errors).toBe(7);
    expect(p2.rows[0]!.errors[0]).toBe("Track est compris à partir de Pro");
  });

  it("300 recherches : import CSV, actions groupées (pause, reprise, duplication, suppression), audit", async () => {
    if (!available) return;
    const ctx = await setupOrg("starter");
    const csv = "nom;mots_cles;prix_max\n" + Array.from({ length: 300 }, (_, i) => `Recherche ${i};article ${i};${10 + (i % 40)}`).join("\n");
    const res = await filtersIo.importFilters(ctx, { content: csv });
    expect(res.created.bot).toBe(300);
    const list = await radar.listSearches(ctx);
    expect(list).toHaveLength(300);
    const ids = list.map((s) => s.id);
    const off = await radar.bulkSearches(ctx, { action: "disable", ids });
    expect(off.done).toBe(300);
    expect((await radar.listSearches(ctx)).every((s) => !s.enabled)).toBe(true);
    await radar.bulkSearches(ctx, { action: "enable", ids: ids.slice(0, 10) });
    const dup = await radar.bulkSearches(ctx, { action: "duplicate", ids: ids.slice(0, 2) });
    expect(dup.done).toBe(2);
    expect((await radar.listSearches(ctx)).filter((s) => s.name.endsWith("(copie)"))).toHaveLength(2);
    const del = await radar.bulkSearches(ctx, { action: "delete", ids: [...ids, "inconnu"] });
    expect(del).toMatchObject({ done: 300, refused: [{ id: "inconnu", reason: "Recherche introuvable." }] });
    expect(await radar.listSearches(ctx)).toHaveLength(2);
    expect((await auditOf(ctx)).filter((x) => x.action === "radar.searches_bulk").map((x) => x.meta.action)).toEqual(["disable", "enable", "duplicate", "delete"]);
    expect(await status(() => radar.bulkSearches(ctx, { action: "delete", ids: [] }))).toBe(400);
    expect(await status(() => radar.bulkSearches({ ...ctx, role: "viewer" }, { action: "delete", ids }))).toBe(403);
  });

  it("Track groupé : reprise sous le quota de filtres actifs, pas de duplication", async () => {
    if (!available) return;
    const ctx = await setupOrg("pro");
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await track.createFilter(ctx, { name: `F${i}`, criteria: { keywords: [`k${i}`] }, enabled: false })).id);
    expect((await track.bulkFilters(ctx, { action: "enable", ids })).done).toBe(5);
    expect((await track.bulkFilters(ctx, { action: "disable", ids: ids.slice(0, 2) })).done).toBe(2);
    expect(await status(() => track.bulkFilters(ctx, { action: "duplicate", ids }))).toBe(400);
    const del = await track.bulkFilters(ctx, { action: "delete", ids: ids.slice(0, 2) });
    expect(del.done).toBe(2);
    expect(await track.listFilters(ctx)).toHaveLength(3);
  });
});

describe("Migration : archive ZIP d'un autre outil, lue sur le serveur", () => {
  const zip = () => zipSync({
    "Export Bleam/recherches.csv": strToU8("Nom;URL;Taille\nNike Air;https://www.vinted.fr/catalog?search_text=nike%20air&price_to=45&brand_ids[]=53;42\nMauvaise;https://example.com/x;\n"),
    "Export Bleam/negociation.txt": strToU8("Remise max : 20 %\nMessage d'accueil : Bonjour et merci !\nMot de passe : Secret123\n"),
    "Export Bleam/photos/a.jpg": new Uint8Array([0xff, 0xd8]),
    "Export Bleam/inconnu.bin": strToU8("???"),
    "../../evil.csv": strToU8("nom;url\nx;y"),
  });

  it("classe chaque fichier, prépare les réglages (sans garder le contenu) et l'aperçu des filtres ; la confirmation crée les recherches", async () => {
    if (!available) return;
    const ctx = await setupOrg("agence");
    const r = await migration.importZip(ctx, { fileName: "bleam.zip", contentBase64: b64(zip()), declaredSource: "bleam" });
    const byPath = Object.fromEntries(r.files.map((f) => [f.path, f.kind]));
    expect(byPath).toMatchObject({ "Export Bleam/recherches.csv": "filters", "Export Bleam/negociation.txt": "settings", "Export Bleam/photos/a.jpg": "image", "Export Bleam/inconnu.bin": "unknown", "../../evil.csv": "ignored" });
    expect(r.settings!.mapping.fields.map((f) => f.target)).toEqual(expect.arrayContaining(["marginRules.maxDiscountRate", "messages.greeting"]));
    expect(JSON.stringify(r.settings)).not.toMatch(/Secret123/);
    const stored = await owner.query("select raw_input from migration_mappings where id = $1", [r.settings!.id]);
    expect(stored.rows[0].raw_input).toBeNull();
    expect(r.filters!.preview.counts).toMatchObject({ total: 2, ready: 1, errors: 1 });
    expect(r.filters!.preview.rows[0]!.warnings.join(" ")).toMatch(/Export Bleam\/recherches\.csv.*marques \(identifiants Vinted\)/);
    const done = await filtersIo.importFilters(ctx, { fileName: "bleam.zip", content: r.filters!.payload });
    expect(done.created.bot).toBe(1);
    const [s] = await radar.listSearches(ctx);
    expect(s).toMatchObject({ name: "Nike Air", criteria: { keywords: ["nike air"], sizes: ["42"], maxPriceCents: 4500 } });
    expect((await auditOf(ctx)).map((x) => x.action)).toEqual(expect.arrayContaining(["migration.zip_imported", "filters.imported"]));
  });

  it("refuse une bombe, un faux ZIP et un rôle sans droit, sans rien créer", async () => {
    if (!available) return;
    const ctx = await setupOrg("agence");
    const bomb = zipSync({ "bombe.csv": new Uint8Array(3_000_000) }, { level: 9 });
    await expect(migration.importZip(ctx, { contentBase64: b64(bomb) })).rejects.toMatchObject({ status: 400, code: "zip_refused" });
    await expect(migration.importZip(ctx, { fileName: "photo.zip", contentBase64: b64(strToU8("ÿØÿ une image renommée en .zip")) })).rejects.toMatchObject({ status: 400, code: "zip_refused" });
    await expect(migration.importZip(ctx, { contentBase64: "%%%" })).rejects.toMatchObject({ status: 400 });
    await expect(migration.importZip({ ...ctx, role: "operator" }, { contentBase64: b64(zip()) })).rejects.toMatchObject({ status: 403 });
    expect(await owner.query("select count(*)::int as n from migration_mappings where org_id = $1", [ctx.orgId]).then((q) => q.rows[0].n)).toBe(0);
  });
});
