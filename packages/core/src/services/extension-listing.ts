import { z } from "zod";
import { VINTED_PRICE_CHANGES_CLOSED_TEXT, VINTED_PRICE_CHANGES_OPEN, itemCondition, vintedUrl, type InventoryItem } from "@selio/contracts";
import { repos, type Tx } from "@selio/db";
import { AppError, nowIso, requireAction, withOrg, type OrgContext } from "../context";
import { newId } from "@selio/domain";
import { cloudSettings } from "./cloud";
import { createItemTx, updateItemTx } from "./items";

/**
 * Actions MANUELLES sous chaque annonce de son propre dressing Vinted (extension 0.3.0, « Dressing intelligent ») :
 * - Hausse de prix, Baisse de prix, maintenant ou à une date (« Planifier ») : FAITES PAR L'EXTENSION dans le Chrome
 *   du vendeur (1er décembre 2026) — page de modification de l'annonce, nouveau prix, « Enregistrer », confirmation ;
 *   le prix de l'article Selio suit. Jamais sous le prix plancher.
 * - Republier : pas encore automatisé (il faudrait recréer l'annonce avec ses photos) ; la tâche est enregistrée et
 *   l'écran le dit.
 * - « Enregistrer les modifications de l'annonce » : les champs lus sur la page Vinted (titre, description, prix,
 *   marque, taille, état) mettent à jour l'article du stock Selio (créé s'il n'existe pas encore).
 * Fichier séparé pour faciliter la fusion avec la « Gestion de stock intelligente » construite en parallèle.
 */

export const LISTING_ACTIONS = ["republish", "price_up", "price_down"] as const;
export type ListingAction = (typeof LISTING_ACTIONS)[number];
export const LISTING_ACTION_LABELS: Record<ListingAction, string> = { republish: "Republier", price_up: "Hausse de prix", price_down: "Baisse de prix" };

export const listingActionInput = z
  .object({
    externalRef: z.string().regex(/^\d{1,20}$/),
    action: z.enum(LISTING_ACTIONS),
    /** Variation de prix en pourcentage (hausse ou baisse), 1 à 50 ; ignorée pour « Republier ». */
    percent: z.number().int().min(1).max(50).default(10),
    /** Date d'exécution (« Planifier ») ; absente : dès que possible. */
    runAt: z.string().datetime().nullable().default(null),
  })
  .strict();

export interface ListingActionResult {
  jobId: string;
  /** planned : action lourde autorisée, la tâche attend son heure ; waiting_activation : actions lourdes fermées sur ce serveur. */
  state: "planned" | "waiting_activation";
  scheduledFor: string;
  /** Nouveau prix visé (hausse, baisse) ; jamais sous le plancher. */
  targetPriceCents: number | null;
  message: string;
}

export function planListingAction(ctx: OrgContext, raw: unknown): Promise<ListingActionResult> {
  requireAction(ctx, "items.write");
  const parsed = listingActionInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Action invalide", 400, parsed.error.flatten());
  const a = parsed.data;
  const now = ctx.services.now();
  if (a.runAt && new Date(a.runAt).getTime() < now.getTime() - 60_000) throw new AppError("validation", "La date choisie est déjà passée.", 400);
  if (a.action !== "republish" && !VINTED_PRICE_CHANGES_OPEN) return Promise.reject(new AppError("price_changes_closed", VINTED_PRICE_CHANGES_CLOSED_TEXT, 409));
  const heavy = cloudSettings(ctx.services).heavyActions;
  return withOrg(ctx, async (tx) => {
    const item = (await repos.items.all(tx)).find((i) => i.externalRef === a.externalRef && i.status !== "archived" && i.status !== "sold");
    if (!item) throw new AppError("not_found", "Annonce inconnue de Selio : enregistrez-la d'abord dans le stock.", 404);
    let target: number | null = null;
    if (a.action !== "republish") {
      if (item.listedPriceCents === null) throw new AppError("validation", "Prix affiché inconnu dans Selio : enregistrez d'abord l'annonce.", 400);
      const factor = a.action === "price_up" ? 1 + a.percent / 100 : 1 - a.percent / 100;
      target = Math.round((item.listedPriceCents * factor) / 10) * 10;
      if (a.action === "price_down" && item.floorPriceCents !== null && target < item.floorPriceCents) target = item.floorPriceCents;
    }
    const scheduledFor = a.runAt ?? nowIso(ctx);
    // Hausse ou baisse de prix : faite PAR L'EXTENSION dans le Chrome du vendeur (page de modification de l'annonce,
    // nouveau prix, « Enregistrer »), sans attendre d'activation (décision du 1er décembre 2026). Elle part avec la
    // prochaine action de l'automatisation du compte Vinted de l'annonce.
    if (a.action !== "republish" && target !== null) {
      const vinted = (await repos.connections.list(tx)).filter((c) => c.provider === "vinted" && c.status !== "disconnected");
      const connectionId = item.connectionId && vinted.some((c) => c.id === item.connectionId) ? item.connectionId : vinted.length === 1 ? vinted[0]!.id : null;
      if (!connectionId) throw new AppError("validation", "Compte Vinted de l'annonce inconnu : reliez l'article à son compte Vinted dans le stock.", 400);
      const job = await repos.jobs.create(tx, {
        kind: "automation.evaluate", status: "queued", ruleId: null, runsIn: "browser", maxAttempts: 1,
        dedupeKey: `ext.listing:${item.id}:${a.action}:${scheduledFor}`,
        payload: { extAuto: true, connectionId, cloudKind: "edit_price", listingAction: a.action, heavy: true, itemId: item.id, externalRef: a.externalRef, ruleName: LISTING_ACTION_LABELS[a.action], targetPriceCents: target },
        result: { awaitingBrowser: true, note: "Changement de prix fait par l'extension." },
        scheduledFor, createdAt: nowIso(ctx),
      });
      await repos.audit.add(tx, { actorUserId: ctx.userId, action: "listing_action.planned", targetType: "inventory_item", targetId: item.id, meta: { action: a.action, targetPriceCents: target, browser: true }, ip: ctx.ip });
      const when = a.runAt ? `le ${new Date(a.runAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}` : "dans les prochaines minutes";
      return {
        jobId: job.id, state: "planned", scheduledFor, targetPriceCents: target,
        message: `${LISTING_ACTION_LABELS[a.action]} : le prix passera à ${(target / 100).toFixed(2).replace(".", ",")} € sur Vinted ${when}, par l'extension (Chrome ouvert, automatisation du compte activée). Rien d'autre à faire.`,
      };
    }
    // Republier : FAIT PAR L'EXTENSION (1er décembre 2026) — la copie est publiée sur Vinted (page « Vendre »), puis
    // l'ancienne annonce est supprimée.
    if (a.action === "republish") {
      const connectionId = connectionOfItem(await repos.connections.list(tx), item.connectionId);
      if (!connectionId) throw new AppError("validation", "Compte Vinted de l'annonce inconnu : reliez l'article à son compte Vinted dans le stock.", 400);
      const job = await queuePublishTx(tx, item.id, connectionId, scheduledFor, a.externalRef);
      await repos.audit.add(tx, { actorUserId: ctx.userId, action: "listing_action.planned", targetType: "inventory_item", targetId: item.id, meta: { action: a.action, browser: true }, ip: ctx.ip });
      const when = a.runAt ? `le ${new Date(a.runAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}` : "dans les prochaines minutes";
      return { jobId: job.id, state: "planned", scheduledFor, targetPriceCents: null, message: `Republication : l'annonce sera publiée de nouveau sur Vinted ${when}, puis l'ancienne supprimée, par l'extension (Chrome ouvert, automatisation du compte activée).` };
    }
    const job = await repos.jobs.create(tx, {
      kind: "automation.evaluate", status: "queued", ruleId: null, runsIn: "browser", maxAttempts: 1,
      dedupeKey: `ext.listing:${item.id}:${a.action}:${scheduledFor}`,
      payload: { listingAction: a.action, heavy: true, itemId: item.id, externalRef: a.externalRef, ruleName: LISTING_ACTION_LABELS[a.action], ...(target !== null ? { targetPriceCents: target } : {}), waitingActivation: !heavy },
      // Jamais exécutée par le worker (aucune action sur Vinted côté serveur) : elle attend un exécuteur ouvert.
      result: { awaitingBrowser: true, note: heavy ? "Action lourde planifiée." : "En attente d'activation des actions lourdes." },
      scheduledFor, createdAt: nowIso(ctx),
    });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "listing_action.planned", targetType: "inventory_item", targetId: item.id, meta: { action: a.action, heavyAllowed: heavy }, ip: ctx.ip });
    return {
      jobId: job.id, state: heavy ? "planned" : "waiting_activation", scheduledFor, targetPriceCents: target,
      message: heavy
        ? `${LISTING_ACTION_LABELS[a.action]} planifiée : Selio l'exécutera au moment prévu, dans les limites du serveur.`
        : `${LISTING_ACTION_LABELS[a.action]} enregistrée, en attente d'activation : les actions lourdes sur Vinted (republier, changer un prix) ne sont pas encore ouvertes. Rien n'est fait sur Vinted.`,
    };
  });
}

/** Champs d'annonce lus sur la page Vinted (son propre article). */
export const listingSyncInput = z
  .object({
    externalRef: z.string().regex(/^\d{1,20}$/),
    url: vintedUrl,
    title: z.string().trim().min(1).max(200),
    description: z.string().max(2000).default(""),
    priceCents: z.number().int().min(0).max(10_000_000).nullable(),
    brand: z.string().trim().max(80).nullable(),
    size: z.string().trim().max(40).nullable(),
    condition: itemCondition.nullable(),
    connectionId: z.string().min(1).max(64).nullable().default(null),
  })
  .strict();

/**
 * Compte Vinted annoncé par l'extension : gardé seulement s'il appartient à l'organisation (lecture sous RLS) et
 * que c'est bien un compte Vinted ; sinon l'article est créé sans compte (jamais de lien vers un compte inconnu).
 */
async function ownVintedConnection(tx: Tx, connectionId: string | null): Promise<string | null> {
  if (!connectionId) return null;
  return (await repos.connections.list(tx)).some((c) => c.id === connectionId && c.provider === "vinted") ? connectionId : null;
}

/** « Enregistrer les modifications de l'annonce » : met à jour (ou crée) l'article du stock Selio. */
export function syncListing(ctx: OrgContext, raw: unknown): Promise<{ item: InventoryItem; created: boolean }> {
  requireAction(ctx, "items.write");
  const parsed = listingSyncInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Annonce illisible", 400, parsed.error.flatten());
  const l = parsed.data;
  return withOrg(ctx, async (tx) => {
    const existing = (await repos.items.all(tx)).find((i) => i.externalRef === l.externalRef);
    const fields = { title: l.title, description: l.description, brand: l.brand, size: l.size, ...(l.condition ? { condition: l.condition } : {}), ...(l.priceCents !== null ? { listedPriceCents: l.priceCents } : {}) };
    if (existing) {
      // Un prix plancher au-dessus du nouveau prix serait refusé : le plancher suit alors le prix.
      const floor = existing.floorPriceCents !== null && l.priceCents !== null && existing.floorPriceCents > l.priceCents ? { floorPriceCents: l.priceCents } : {};
      return { item: await updateItemTx(ctx, tx, existing.id, { ...fields, ...floor }), created: false };
    }
    const connectionId = await ownVintedConnection(tx, l.connectionId);
    const item = await createItemTx(ctx, tx, { ...fields, condition: l.condition ?? "good", externalRef: l.externalRef, externalUrl: l.url, status: "listed", purchasePriceCents: 0, tags: ["capture-extension"], ...(connectionId ? { connectionId } : {}) }, "Capture via l'extension");
    return { item, created: true };
  });
}

/** Annonces lues sur les cartes de son dressing Vinted (titre, prix, lien) : moins complet qu'une page d'annonce. */
export const autoSaveInput = z.object({
  connectionId: z.string().min(1).max(64).nullable().default(null),
  listings: z.array(z.object({
    externalRef: z.string().regex(/^\d{1,20}$/),
    url: vintedUrl,
    title: z.string().trim().min(1).max(200),
    priceCents: z.number().int().min(0).max(10_000_000).nullable(),
    /** Photos de l'annonce (adresses https des images Vinted), dans l'ordre. */
    photoUrls: z.array(z.string().max(500).regex(/^https:\/\/[^\s"'<>]+$/)).max(12).default([]),
  }).strict()).min(1).max(60),
}).strict();

/**
 * Sauvegarde automatique du dressing (retour d'Ibrahim §1) : chaque annonce de son dressing Vinted encore inconnue
 * de Selio entre dans le stock, sans clic. Les annonces déjà connues ne sont pas modifiées (la page de l'annonce
 * reste la source complète : description, marque, taille, état). Réglage « sauvegarde automatique » coupé : rien.
 */
export function autoSaveListings(ctx: OrgContext, raw: unknown): Promise<{ enabled: boolean; created: number; photosAdded: number }> {
  requireAction(ctx, "items.write");
  const parsed = autoSaveInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Annonces illisibles", 400, parsed.error.flatten());
  const { listings } = parsed.data;
  return withOrg(ctx, async (tx) => {
    const org = await repos.orgs.byId(tx, ctx.orgId);
    if (!org.settings.dressing.autoSave) return { enabled: false, created: 0, photosAdded: 0 };
    const connectionId = await ownVintedConnection(tx, parsed.data.connectionId);
    const byRef = new Map((await repos.items.all(tx)).filter((i) => i.externalRef).map((i) => [i.externalRef!, i]));
    let created = 0;
    let photosAdded = 0;
    for (const l of listings) {
      const photos = l.photoUrls.map((url, position) => ({ id: newId(), url, alt: l.title, position }));
      const existing = byRef.get(l.externalRef);
      if (existing) {
        // Déjà dans Selio : on ne touche à rien de ce que le vendeur a pu corriger, sauf des photos encore absentes.
        if (existing.photos.length === 0 && photos.length > 0) {
          await repos.items.update(tx, existing.id, { photos });
          await repos.itemEvents.add(tx, { itemId: existing.id, actorUserId: ctx.userId, kind: "updated", changes: { photos: { from: 0, to: photos.length } }, note: "Photos reprises de Vinted (sauvegarde automatique)" });
          photosAdded++;
        }
        continue;
      }
      const item = await createItemTx(ctx, tx, {
        title: l.title, description: "", condition: "good", externalRef: l.externalRef, externalUrl: l.url, status: "listed", purchasePriceCents: 0,
        tags: ["sauvegarde-auto"], ...(l.priceCents !== null ? { listedPriceCents: l.priceCents } : {}), ...(connectionId ? { connectionId } : {}),
        ...(photos.length ? { photos } : {}),
      }, "Sauvegarde automatique du dressing (extension)");
      byRef.set(l.externalRef, item);
      created++;
    }
    return { enabled: true, created, photosAdded };
  });
}

// ---------------------------------------------------------------- publication sur Vinted par l'extension

/** Compte Vinted de l'article, sinon le seul compte Vinted relié ; null si on ne peut pas choisir. */
function connectionOfItem(connections: { id: string; provider: string; status: string }[], itemConnectionId: string | null): string | null {
  const vinted = connections.filter((c) => c.provider === "vinted" && c.status !== "disconnected");
  return itemConnectionId && vinted.some((c) => c.id === itemConnectionId) ? itemConnectionId : vinted.length === 1 ? vinted[0]!.id : null;
}

/**
 * Republication décidée par la gestion de stock : même tâche que « Republier » du dressing (copie publiée par
 * l'extension, puis l'ancienne annonce supprimée), avec le prix et le titre de la republication. Null sans annonce
 * Vinted connue ou sans compte Vinted identifiable.
 */
export async function queueAutopilotRepublishTx(tx: Tx, item: { id: string; externalRef: string | null; connectionId: string | null }, d: { scheduledFor: string; dedupeKey: string; priceCents: number | null; title: string | null; extra: Record<string, unknown> }) {
  if (!item.externalRef) return null;
  const connectionId = connectionOfItem(await repos.connections.list(tx), item.connectionId);
  if (!connectionId) return null;
  return repos.jobs.create(tx, {
    kind: "automation.evaluate", status: "queued", ruleId: null, runsIn: "browser", maxAttempts: 1, dedupeKey: d.dedupeKey,
    payload: { extAuto: true, connectionId, cloudKind: "publish_listing", heavy: true, itemId: item.id, republishOf: item.externalRef, listingAction: "republish", autopilot: true, ruleName: "Gestion de stock intelligente", ...(d.priceCents !== null ? { priceCents: d.priceCents } : {}), ...(d.title ? { title: d.title } : {}), ...d.extra },
    result: { awaitingBrowser: true, note: "Republication faite par l'extension." },
    scheduledFor: d.scheduledFor, createdAt: d.scheduledFor,
  });
}

/** Tâche « publier sur Vinted » (republication : `republishOf` = ancienne annonce, supprimée après la publication). */
export async function queuePublishTx(tx: Tx, itemId: string, connectionId: string, scheduledFor: string, republishOf: string | null = null) {
  return repos.jobs.create(tx, {
    kind: "automation.evaluate", status: "queued", ruleId: null, runsIn: "browser", maxAttempts: 1,
    dedupeKey: `ext.publish:${itemId}:${republishOf ?? "new"}:${scheduledFor}`,
    payload: { extAuto: true, connectionId, cloudKind: "publish_listing", heavy: true, itemId, ...(republishOf ? { republishOf, listingAction: "republish" } : {}), ruleName: republishOf ? "Republication" : "Publication" },
    result: { awaitingBrowser: true, note: "Publication faite par l'extension." },
    scheduledFor, createdAt: scheduledFor,
  });
}

export const publishItemInput = z.object({ itemIds: z.array(z.string().min(1).max(64)).min(1).max(50) }).strict();

/**
 * « Publier sur Vinted » (un ou plusieurs articles) : une tâche par article, faite par l'extension dans le Chrome du
 * vendeur (automatisation du compte activée). Articles sans photo ou sans prix : refusés avec la raison.
 */
export function publishItems(ctx: OrgContext, raw: unknown): Promise<{ queued: number; refused: { itemId: string; reason: string }[] }> {
  requireAction(ctx, "items.write");
  const parsed = publishItemInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Articles invalides", 400, parsed.error.flatten());
  const now = nowIso(ctx);
  return withOrg(ctx, async (tx) => {
    const connections = await repos.connections.list(tx);
    let queued = 0;
    const refused: { itemId: string; reason: string }[] = [];
    for (const id of parsed.data.itemIds) {
      const item = await repos.items.byId(tx, id).catch(() => null);
      const connectionId = item ? connectionOfItem(connections, item.connectionId) : null;
      const reason = !item ? "Article introuvable." : item.status === "sold" || item.status === "archived" ? "Article vendu ou archivé." : item.photos.length === 0 ? "Ajoutez au moins une photo." : !item.listedPriceCents || item.listedPriceCents < 100 ? "Indiquez un prix de vente." : item.externalRef ? "Déjà publié sur Vinted (utilisez « Republier »)." : !connectionId ? "Reliez l'article à son compte Vinted." : null;
      if (reason || !item || !connectionId) {
        refused.push({ itemId: id, reason: reason ?? "Article introuvable." });
        continue;
      }
      await queuePublishTx(tx, item.id, connectionId, now);
      await repos.audit.add(tx, { actorUserId: ctx.userId, action: "listing_action.planned", targetType: "inventory_item", targetId: item.id, meta: { action: "publish", browser: true }, ip: ctx.ip });
      queued++;
    }
    return { queued, refused };
  });
}
