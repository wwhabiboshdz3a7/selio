import { z } from "zod";
import { itemCondition, type InventoryItem } from "@selio/contracts";
import { repos } from "@selio/db";
import { AppError, nowIso, requireAction, withOrg, type OrgContext } from "../context";
import { cloudSettings } from "./cloud";
import { createItemTx, updateItemTx } from "./items";

/**
 * Actions MANUELLES sous chaque annonce de son propre dressing Vinted (extension 0.3.0, « Dressing intelligent ») :
 * - Republier, Hausse de prix, Baisse de prix, maintenant ou à une date (« Planifier ») : une tâche est enregistrée
 *   dans Selio. Republier ou changer un prix SUR VINTED est une action lourde : elle n'est exécutée que si le
 *   serveur autorise les actions lourdes (CLOUD_HEAVY_ACTIONS) ; sinon la tâche attend et l'écran dit « en attente
 *   d'activation ». L'extension n'exécute aujourd'hui aucune action lourde (aucun clic sur Vinted) : la tâche reste
 *   en file, visible dans Selio, jusqu'à ce qu'un exécuteur soit ouvert côté serveur.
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
    url: z.string().url().max(500),
    title: z.string().trim().min(1).max(200),
    description: z.string().max(2000).default(""),
    priceCents: z.number().int().min(0).max(10_000_000).nullable(),
    brand: z.string().trim().max(80).nullable(),
    size: z.string().trim().max(40).nullable(),
    condition: itemCondition.nullable(),
    connectionId: z.string().min(1).max(64).nullable().default(null),
  })
  .strict();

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
    const item = await createItemTx(ctx, tx, { ...fields, condition: l.condition ?? "good", externalRef: l.externalRef, externalUrl: l.url, status: "listed", purchasePriceCents: 0, tags: ["capture-extension"], ...(l.connectionId ? { connectionId: l.connectionId } : {}) }, "Capture via l'extension");
    return { item, created: true };
  });
}
