import { FLOOR_ABOVE_LISTED_MESSAGE, adjustedPrice, bulkItemAction, floorAboveListed, inventoryItemCreate, inventoryItemUpdate, inventoryQuery, namedMeasurementField, photoRole, type InventoryEvent, type InventoryItem, type ItemSummary, type NamedMeasurementField, type Page, type PhotoRole } from "@selio/contracts";
import { repos } from "@selio/db";
import { z } from "zod";
import { ITEM_TRANSITIONS, applyVariant, dataUrlHead, photoContentProblem, canChangeItemStatus, checkListing, diffItem, newId, nextSku, recordRepublication, republicationPlan, toCsv, EXPORT_HEADERS, inventoryToCsvRow, type ListingCheck } from "@selio/domain";
import { PLAN_QUOTAS } from "@selio/demo-data";
import { AppError, nowIso, requireAction, seesFinances, validationError, withOrg, type OrgContext } from "../context";
import type { Tx } from "@selio/db";
import { syncAfterSaleTx, type SaleHint, type SyncResult } from "./stock-sync";
import { relistSoldTx } from "./stock-relist";

export function listItems(ctx: OrgContext, raw: unknown): Promise<Page<InventoryItem>> {
  const q = inventoryQuery.safeParse(raw ?? {});
  if (!q.success) throw new AppError("validation", "Filtres invalides", 400, q.error.flatten());
  // Filtre par marge : il révélerait les prix d'achat, ignoré pour un rôle sans « finances.read ».
  const query = seesFinances(ctx.role) ? q.data : { ...q.data, margin: undefined };
  return withOrg(ctx, (tx) => repos.items.list(tx, query));
}

/**
 * Compteurs en tête de « Articles et stock » : en stock, en ligne, vendus ce mois, valeur du stock (au prix
 * d'achat : null sans « finances.read »), valeur en ligne, sans photo, à republier (réglage du dressing).
 */
export function itemSummary(ctx: OrgContext): Promise<ItemSummary> {
  requireAction(ctx, "items.read");
  const now = ctx.services.now();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  return withOrg(ctx, async (tx) => {
    const org = await repos.orgs.byId(tx, ctx.orgId);
    const republishAfterDays = org.settings.dressing.republishAfterDays;
    const s = await repos.items.summary(tx, { monthStart, republishAfterDays });
    return { ...s, stockValueCents: seesFinances(ctx.role) ? s.stockValueCents : null, republishAfterDays };
  });
}

export const listBrands = (ctx: OrgContext) => withOrg(ctx, (tx) => repos.items.brands(tx));
/** Filtres « intelligents » : marques et catégories déjà vendues (sinon celles du stock). */
export const listSoldFacets = (ctx: OrgContext) => withOrg(ctx, (tx) => repos.items.soldFacets(tx));
export const getItem = (ctx: OrgContext, id: string) => withOrg(ctx, (tx) => repos.items.byId(tx, id));
export const itemHistory = (ctx: OrgContext, id: string): Promise<InventoryEvent[]> => withOrg(ctx, (tx) => repos.itemEvents.forItem(tx, id));

export async function createItemTx(ctx: OrgContext, tx: Tx, raw: unknown, note = "Création"): Promise<InventoryItem> {
  const parsed = inventoryItemCreate.safeParse(raw);
  if (!parsed.success) throw invalidItem("Article invalide", parsed.error);
  if (floorAboveListed(parsed.data)) throw new AppError("validation", FLOOR_ABOVE_LISTED_MESSAGE, 400, { fieldErrors: { floorPriceCents: [FLOOR_ABOVE_LISTED_MESSAGE] } });
  assertReadablePhotos(parsed.data.photos);
  const quotas = (await repos.subscriptions.get(tx))?.quotas ?? PLAN_QUOTAS.free;
  if ((await repos.items.countActive(tx)) >= quotas.items) throw new AppError("quota_exceeded", `Quota d'articles atteint (${quotas.items}).`, 402);
  const sku = parsed.data.sku || nextSku(parsed.data.category, await repos.items.skus(tx));
  const now = nowIso(ctx);
  const item = await repos.items.create(tx, { ...parsed.data, sku, listedAt: parsed.data.status === "listed" ? now : null });
  await repos.itemEvents.add(tx, { itemId: item.id, actorUserId: ctx.userId, kind: note === "Import CSV" ? "imported" : note === "Capture via l'extension" ? "captured" : "created", changes: {}, note });
  await repos.audit.add(tx, { actorUserId: ctx.userId, action: "item.created", targetType: "inventory_item", targetId: item.id, ip: ctx.ip });
  return item;
}

export function createItem(ctx: OrgContext, raw: unknown): Promise<InventoryItem> {
  requireAction(ctx, "items.write");
  return withOrg(ctx, (tx) => createItemTx(ctx, tx, raw));
}

/**
 * Options d'une modification : `sale` précise où l'article a été vendu (commande, extension, « Vendu sur … ») ;
 * `onSync` reçoit le résultat de la synchronisation du stock déclenchée par le passage à « vendu ».
 */
export interface UpdateItemOptions {
  sale?: SaleHint;
  onSync?: (r: SyncResult) => void;
}

export async function updateItemTx(ctx: OrgContext, tx: Tx, id: string, raw: unknown, opts: UpdateItemOptions = {}): Promise<InventoryItem> {
  const parsed = inventoryItemUpdate.safeParse(raw);
  if (!parsed.success) throw invalidItem("Modification invalide", parsed.error);
  const { expectedUpdatedAt, ...fields } = parsed.data;
  if (fields.photos) assertReadablePhotos(fields.photos);
  const before = await repos.items.byId(tx, id);
  // Modification concurrente (autre onglet, autre membre) : refus explicite plutôt qu'un écrasement silencieux.
  if (expectedUpdatedAt && new Date(expectedUpdatedAt).getTime() !== new Date(before.updatedAt).getTime()) {
    throw new AppError("item_conflict", "Cet article a été modifié entre-temps (dans un autre onglet ou par un membre de l'équipe). Rechargez la page pour voir sa version actuelle, puis refaites vos changements.", 409, { updatedAt: before.updatedAt });
  }
  const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Partial<InventoryItem>;
  if (("listedPriceCents" in patch || "floorPriceCents" in patch) && floorAboveListed({ listedPriceCents: patch.listedPriceCents !== undefined ? patch.listedPriceCents : before.listedPriceCents, floorPriceCents: patch.floorPriceCents !== undefined ? patch.floorPriceCents : before.floorPriceCents })) {
    throw new AppError("validation", FLOOR_ABOVE_LISTED_MESSAGE, 400, { fieldErrors: { floorPriceCents: [FLOOR_ABOVE_LISTED_MESSAGE] } });
  }
  if (patch.status && patch.status !== before.status && !canChangeItemStatus(before.status, patch.status)) throw new AppError("validation", `Transition de statut interdite : ${before.status} → ${patch.status}`, 400);
  const now = nowIso(ctx);
  if (patch.status === "listed" && !before.listedAt) patch.listedAt = now;
  if (patch.status === "archived") patch.archivedAt = now;
  if (patch.status && patch.status !== "archived") patch.archivedAt = null;
  if (patch.status === "sold" && !before.soldAt) patch.soldAt = now;
  if (patch.status && patch.status !== "sold" && before.status === "sold") patch.soldAt = null;
  const after = await repos.items.update(tx, id, patch);
  const changes = diffItem(before, after);
  if (Object.keys(changes).length > 0) {
    await repos.itemEvents.add(tx, { itemId: id, actorUserId: ctx.userId, kind: changes.status ? "status_changed" : changes.listedPriceCents || changes.floorPriceCents ? "price_changed" : "updated", changes, note: null });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "item.updated", targetType: "inventory_item", targetId: id, meta: { fields: Object.keys(changes) }, ip: ctx.ip });
  }
  // Vendu (sur n'importe quelle plateforme) : les autres annonces de l'article passent « à retirer » (D67).
  if (after.status === "sold" && before.status !== "sold") {
    const r = await syncAfterSaleTx(ctx, tx, after, opts.sale ?? { source: "item_status", connectionId: after.connectionId });
    opts.onSync?.(r);
    // Stock auto : article coché « à remettre en ligne » → nouvel article identique, publié sur le même compte.
    await relistSoldTx(ctx, tx, after);
  }
  return after;
}

export function updateItem(ctx: OrgContext, id: string, raw: unknown): Promise<InventoryItem> {
  requireAction(ctx, "items.write");
  return withOrg(ctx, (tx) => updateItemTx(ctx, tx, id, raw));
}

/** Photo ajoutée par le contributeur photos : image envoyée (data URL réduite), URL HTTPS ou clé de stockage de l'organisation. */
const addedPhoto = z.object({
  url: z.string().min(1).max(4_000_000),
  alt: z.string().trim().max(200).default(""),
});
const addPhotosInput = z.object({ photos: z.array(addedPhoto).min(1).max(12) });

/**
 * Saisie d'article refusée : le message général, suivi du premier motif écrit en français (date d'achat dans le
 * futur, prix hors bornes…) et du nom du champ, pour que l'écran l'affiche tel quel.
 */
function invalidItem(title: string, error: z.ZodError): AppError {
  return validationError(title, error, { title: "Titre", listedPriceCents: "Prix affiché", floorPriceCents: "Prix plancher", purchasePriceCents: "Prix d'achat", purchaseFeesCents: "Frais d'acquisition", purchasedAt: "Date d'achat" });
}

/**
 * Photos envoyées en data URL : le CONTENU doit être une image JPEG, PNG ou WebP (octets magiques), quel que
 * soit le type annoncé. Un PDF renommé, un fichier vide, un SVG ou une photo HEIC sont refusés avec un message
 * clair au lieu d'être enregistrés puis affichés comme une image cassée.
 */
export function dataUrlPhotoProblem(url: string, name?: string): string | null {
  const head = dataUrlHead(url);
  if (!head) return null;
  return photoContentProblem(head.bytes, name ? { name } : {});
}

function assertReadablePhotos(photos: readonly { url: string; alt?: string }[]): void {
  for (const p of photos) {
    const problem = dataUrlPhotoProblem(p.url, p.alt || undefined);
    if (problem) throw new AppError("photo_rejected", problem, 400, { reason: "unreadable" });
  }
}

function acceptablePhotoUrl(url: string, orgId: string): boolean {
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) return dataUrlPhotoProblem(url) === null;
  if (/^https:\/\/[^\s"'<>]+$/.test(url)) return true;
  return url.startsWith(`org/${orgId}/item-photo/`) && /^[A-Za-z0-9/._-]+$/.test(url);
}

/** Brouillon du générateur : les champs de l'annonce, rien d'autre (ni prix d'achat, ni plancher, ni publication). */
const studioDraftInput = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().max(5000).default(""),
  brand: z.string().trim().max(80).nullable().default(null),
  size: z.string().trim().max(40).nullable().default(null),
  category: z.string().max(40).optional(),
  condition: z.string().max(40).optional(),
  listedPriceCents: z.number().int().min(0).max(10_000_000).nullable().default(null),
  photos: z.array(addedPhoto.extend({ id: z.string().max(80).optional() })).max(12).default([]),
  attributes: z.record(z.string(), z.unknown()).optional(),
});

/**
 * Brouillon d'annonce du générateur (POST /api/studio/drafts, « studio.generate ») : seule voie d'écriture du
 * stock ouverte au contributeur photos, qui lance le générateur et doit pouvoir garder l'annonce générée. Le
 * brouillon est créé « en stock », sans prix d'achat ni frais (0, à compléter par l'équipe), sans plancher,
 * sans compte Vinted et jamais publié : publier, fixer les prix et choisir le compte restent à l'exécuteur et
 * au-dessus (« items.write »). Les photos suivent les mêmes règles que l'ajout de photos.
 */
export function createStudioDraft(ctx: OrgContext, raw: unknown): Promise<InventoryItem> {
  requireAction(ctx, "studio.generate");
  const parsed = studioDraftInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Brouillon invalide", 400, parsed.error.flatten());
  const d = parsed.data;
  assertReadablePhotos(d.photos);
  const bad = d.photos.filter((p) => !acceptablePhotoUrl(p.url, ctx.orgId));
  if (bad.length) throw new AppError("validation", "Photo refusée : image JPEG, PNG ou WebP, adresse HTTPS ou photo téléversée de l'organisation.", 400);
  return withOrg(ctx, (tx) => createItemTx(ctx, tx, {
    title: d.title, description: d.description, brand: d.brand, size: d.size,
    ...(d.category ? { category: d.category } : {}), ...(d.condition ? { condition: d.condition } : {}),
    listedPriceCents: d.listedPriceCents,
    photos: d.photos.map((p, position) => ({ id: p.id ?? newId(), url: p.url, alt: p.alt || d.title, position })),
    purchasePriceCents: 0, purchaseFeesCents: 0, floorPriceCents: null, status: "in_stock", connectionId: null,
    tags: ["générateur", "brouillon"],
    attributes: d.attributes ?? {},
  }, "Brouillon du générateur"));
}

/**
 * Ajout de photos à un article, et rien d'autre (§5.15) : seul droit d'écriture du contributeur photos
 * (« items.photos.write »). Les photos s'ajoutent après les existantes (12 au plus par article) ; aucun autre
 * champ de l'article n'est modifiable par cette voie (ni prix, ni statut, ni description).
 */
export function addItemPhotos(ctx: OrgContext, id: string, raw: unknown): Promise<InventoryItem> {
  requireAction(ctx, "items.photos.write");
  const parsed = addPhotosInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", parsed.error.issues[0]?.message ?? "Photos invalides", 400, parsed.error.flatten());
  assertReadablePhotos(parsed.data.photos);
  const bad = parsed.data.photos.find((p) => !acceptablePhotoUrl(p.url, ctx.orgId));
  if (bad) throw new AppError("validation", "Photo refusée : image JPEG, PNG ou WebP, adresse HTTPS ou photo envoyée par Selio pour votre organisation.", 400);
  return withOrg(ctx, async (tx) => {
    const before = await repos.items.byId(tx, id);
    if (before.photos.length + parsed.data.photos.length > 12) throw new AppError("validation", `12 photos au plus par article (${before.photos.length} déjà).`, 400);
    const start = before.photos.reduce((m, p) => Math.max(m, p.position + 1), before.photos.length);
    const photos = [...before.photos, ...parsed.data.photos.map((p, i) => ({ id: newId(), url: p.url, alt: p.alt, position: start + i }))];
    const after = await repos.items.update(tx, id, { photos });
    await repos.itemEvents.add(tx, { itemId: id, actorUserId: ctx.userId, kind: "updated", changes: { photos: { from: before.photos.length, to: photos.length } }, note: "Photos ajoutées" });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "item.photos_added", targetType: "inventory_item", targetId: id, meta: { added: parsed.data.photos.length, total: photos.length }, ip: ctx.ip });
    return after;
  });
}

export function setItemStatus(ctx: OrgContext, id: string, status: InventoryItem["status"]): Promise<InventoryItem> {
  requireAction(ctx, "items.write");
  if (!Object.keys(ITEM_TRANSITIONS).includes(status)) throw new AppError("validation", "Statut inconnu", 400);
  return withOrg(ctx, (tx) => updateItemTx(ctx, tx, id, { status }));
}

export function deleteItem(ctx: OrgContext, id: string): Promise<void> {
  requireAction(ctx, "items.delete");
  return withOrg(ctx, async (tx) => {
    const it = await repos.items.byId(tx, id);
    if ((await repos.orders.forItem(tx, id)).length > 0) throw new AppError("conflict", "Cet article est lié à une commande : archivez-le plutôt.", 409);
    await repos.items.delete(tx, id);
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "item.deleted", targetType: "inventory_item", targetId: id, meta: { title: it.title }, ip: ctx.ip });
  });
}

export function bulkItems(ctx: OrgContext, raw: unknown): Promise<{ affected: number }> {
  requireAction(ctx, raw && typeof raw === "object" && (raw as { action?: string }).action === "delete" ? "items.delete" : "items.write");
  const parsed = bulkItemAction.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Action en lot invalide", 400, parsed.error.flatten());
  const action = parsed.data;
  if (action.action === "set_price" && action.listedPriceCents === undefined) throw new AppError("validation", "Indiquez le nouveau prix.", 400);
  if (action.action === "adjust_price" && action.priceRate === undefined) throw new AppError("validation", "Indiquez le pourcentage d'ajustement.", 400);
  return withOrg(ctx, async (tx) => {
    let affected = 0;
    let republishSettings: number | undefined;
    for (const id of action.ids) {
      try {
        const it = await repos.items.byId(tx, id);
        switch (action.action) {
          case "archive": if (it.status !== "archived") { await updateItemTx(ctx, tx, id, { status: "archived" }); affected++; } break;
          case "restore": if (it.status === "archived") { await updateItemTx(ctx, tx, id, { status: "in_stock" }); affected++; } break;
          case "set_status": if (action.status && action.status !== it.status) { await updateItemTx(ctx, tx, id, { status: action.status }); affected++; } break;
          case "set_floor_margin": if (action.floorMarginCents !== undefined) { await updateItemTx(ctx, tx, id, { floorPriceCents: it.purchasePriceCents + it.purchaseFeesCents + action.floorMarginCents }); affected++; } break;
          case "add_tag": if (action.tag && !it.tags.includes(action.tag)) { await updateItemTx(ctx, tx, id, { tags: [...it.tags, action.tag] }); affected++; } break;
          case "delete": if ((await repos.orders.forItem(tx, id)).length === 0) { await repos.items.delete(tx, id); affected++; } break;
          case "set_price": if (action.listedPriceCents !== undefined && action.listedPriceCents !== it.listedPriceCents) { await updateItemTx(ctx, tx, id, { listedPriceCents: action.listedPriceCents }); affected++; } break;
          case "adjust_price": {
            const next = action.priceRate !== undefined ? adjustedPrice(it.listedPriceCents, it.floorPriceCents, action.priceRate) : null;
            if (next !== null && next !== it.listedPriceCents) { await updateItemTx(ctx, tx, id, { listedPriceCents: next }); affected++; }
            break;
          }
          case "republish": {
            if (it.status !== "listed" && it.status !== "reserved") break;
            republishSettings ??= (await repos.orgs.byId(tx, ctx.orgId)).settings.dressing.republishAfterDays;
            const variant = republicationPlan(it, { now: ctx.services.now(), republishAfterDays: republishSettings }).next;
            if (!variant) break;
            await updateItemTx(ctx, tx, id, { ...applyVariant(it, variant), ...recordRepublication(it, variant.id, "manual", nowIso(ctx), newId()) });
            await repos.itemEvents.add(tx, { itemId: id, actorUserId: ctx.userId, kind: "updated", changes: {}, note: `Republication — variante ${variant.index} « ${variant.name} »` });
            affected++;
            break;
          }
        }
      } catch (e) {
        if (e instanceof AppError) continue;
        throw e;
      }
    }
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "item.bulk", targetType: "inventory_item", meta: { action: action.action, affected }, ip: ctx.ip });
    return { affected };
  });
}

export function importItems(ctx: OrgContext, raw: unknown): Promise<{ created: number }> {
  requireAction(ctx, "items.write");
  const list = (raw as { items?: unknown[] })?.items;
  if (!Array.isArray(list) || list.length > 2000) throw new AppError("validation", "Import invalide (2 000 lignes max).", 400);
  return withOrg(ctx, async (tx) => {
    let created = 0;
    for (const input of list) { await createItemTx(ctx, tx, input, "Import CSV"); created++; }
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "item.imported", targetType: "inventory_item", meta: { created }, ip: ctx.ip });
    return { created };
  });
}

export function exportItemsCsv(ctx: OrgContext): Promise<string> {
  requireAction(ctx, "analytics.export");
  return withOrg(ctx, async (tx) => {
    const all = await repos.items.all(tx);
    await repos.usage.record(tx, "export.csv", { kind: "items" });
    return toCsv([EXPORT_HEADERS, ...all.map((i) => inventoryToCsvRow(i))]);
  });
}

// ---------------------------------------------------------------- contrôle des photos et des mesures (§5.14)

/** Scores de netteté calculés par le navigateur (variance du laplacien sur une image réduite), un par photo. */
function parsePhotoScores(raw: unknown): (number | null)[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 12).map((v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null));
}

/**
 * Avertissements NON BLOQUANTS d'une annonce : aucune photo ou trop peu, photo floue (scores fournis par
 * le navigateur), pas de photo d'étiquette, mesures manquantes pour la famille de la pièce. Les mesures de
 * Studio comptent seulement avec leur provenance (jamais une mesure inventée).
 */
export async function listingCheckTx(tx: Tx, item: InventoryItem, photoScores: unknown = []): Promise<ListingCheck> {
  const prep = await tx.maybeOne<{ photos: unknown; measurements: unknown }>("select photos, measurements from studio_preps where org_id = $1 and item_id = $2 order by updated_at desc limit 1", [tx.orgId, item.id]);
  const measurements: NamedMeasurementField[] = Array.isArray(prep?.measurements) ? prep.measurements.flatMap((m) => { const p = namedMeasurementField.safeParse(m); return p.success ? [p.data] : []; }) : [];
  const prepPhotos = Array.isArray(prep?.photos) ? (prep.photos as { role?: unknown }[]) : [];
  const roles: PhotoRole[] | null = prepPhotos.length > 0 && prepPhotos.length === item.photos.length ? prepPhotos.map((p) => { const r = photoRole.safeParse(p.role); return r.success ? r.data : "other"; }) : null;
  return checkListing({ category: item.category, title: item.title, description: item.description, measurements, photos: item.photos.map((p) => ({ alt: p.alt })), photoRoles: roles }, parsePhotoScores(photoScores));
}

export function checkItem(ctx: OrgContext, id: string, photoScores: unknown = []): Promise<ListingCheck> {
  requireAction(ctx, "items.read");
  return withOrg(ctx, async (tx) => listingCheckTx(tx, await repos.items.byId(tx, id), photoScores));
}

/** Création avec contrôle : l'article est enregistré quoi qu'il arrive, les avertissements l'accompagnent. */
export function createItemChecked(ctx: OrgContext, raw: unknown): Promise<InventoryItem & { listingCheck: ListingCheck }> {
  requireAction(ctx, "items.write");
  return withOrg(ctx, async (tx) => {
    const item = await createItemTx(ctx, tx, raw);
    return { ...item, listingCheck: await listingCheckTx(tx, item, (raw as { photoScores?: unknown } | null)?.photoScores) };
  });
}

/** Modification avec contrôle (avertissements non bloquants). */
export function updateItemChecked(ctx: OrgContext, id: string, raw: unknown): Promise<InventoryItem & { listingCheck: ListingCheck }> {
  requireAction(ctx, "items.write");
  return withOrg(ctx, async (tx) => {
    const item = await updateItemTx(ctx, tx, id, raw);
    return { ...item, listingCheck: await listingCheckTx(tx, item, (raw as { photoScores?: unknown } | null)?.photoScores) };
  });
}
