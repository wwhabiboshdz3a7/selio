import type { InventoryItem } from "@selio/contracts";
import { repos, type Tx } from "@selio/db";
import { RELIST_SKIP_REASONS, relistDecision, replaceRelisted } from "@selio/domain";
import { AppError, nowIso, type OrgContext } from "../context";
import { queuePublishTx } from "./extension-listing";
import { createItemTx } from "./items";

/** Marque des articles créés par la remise en ligne après vente. */
export const RELIST_TAG = "remise-en-ligne";

export type RelistResult = { relisted: InventoryItem; scheduledFor: string } | { relisted: null; reason: string };

/**
 * Stock auto, « Remettre en ligne les articles vendus ? » : appelé quand un article passe à « vendu ».
 * Article coché (réglage `automation.stock`) : un nouvel article identique est créé (en stock) et une tâche
 * « publier sur Vinted » part pour le même compte, faite par l'extension (ou Selio Cloud) comme toute publication.
 * Le nouvel article remplace le vendu dans la liste cochée. Rien n'est fait pour un article non coché.
 */
export async function relistSoldTx(ctx: OrgContext, tx: Tx, sold: InventoryItem): Promise<RelistResult> {
  const org = await repos.orgs.byId(tx, ctx.orgId);
  const settings = org.settings.automation.stock;
  if (!settings.enabled || !settings.itemIds.includes(sold.id)) return { relisted: null, reason: RELIST_SKIP_REASONS[settings.enabled ? "not_selected" : "off"] };
  const decision = relistDecision(settings, sold, await repos.connections.list(tx), org.settings.automation.scopes.stock);
  if (!decision.relist) {
    await repos.audit.add(tx, { actorUserId: null, action: "stock.relist_skipped", targetType: "inventory_item", targetId: sold.id, meta: { reason: decision.reason }, ip: ctx.ip });
    return { relisted: null, reason: RELIST_SKIP_REASONS[decision.reason] };
  }
  let copy: InventoryItem;
  try {
    copy = await createItemTx(ctx, tx, {
      title: sold.title, description: sold.description, brand: sold.brand, size: sold.size, category: sold.category, condition: sold.condition,
      photos: sold.photos, purchasePriceCents: sold.purchasePriceCents, purchaseFeesCents: sold.purchaseFeesCents,
      listedPriceCents: sold.listedPriceCents, floorPriceCents: sold.floorPriceCents, purchasedAt: sold.purchasedAt,
      connectionId: decision.connectionId, attributes: sold.attributes, status: "in_stock",
      tags: [...new Set([...sold.tags.filter((t) => t !== RELIST_TAG), RELIST_TAG])],
    }, `Remis en ligne après la vente de « ${sold.title} »`.slice(0, 500));
  } catch (e) {
    // Quota d'articles atteint : la vente reste enregistrée, la remise en ligne est seulement écartée.
    if (e instanceof AppError && e.code === "quota_exceeded") {
      await repos.audit.add(tx, { actorUserId: null, action: "stock.relist_skipped", targetType: "inventory_item", targetId: sold.id, meta: { reason: "quota_exceeded" }, ip: ctx.ip });
      return { relisted: null, reason: e.message };
    }
    throw e;
  }
  const scheduledFor = new Date(new Date(nowIso(ctx)).getTime() + settings.delayMinutes * 60_000).toISOString();
  await queuePublishTx(tx, copy.id, decision.connectionId, scheduledFor);
  const automation = org.settings.automation;
  await repos.orgs.update(tx, ctx.orgId, { settings: { ...org.settings, automation: { ...automation, stock: { ...settings, itemIds: replaceRelisted(settings.itemIds, sold.id, copy.id) } } } });
  await repos.audit.add(tx, { actorUserId: null, action: "stock.relisted", targetType: "inventory_item", targetId: copy.id, meta: { soldItemId: sold.id, connectionId: decision.connectionId, scheduledFor }, ip: ctx.ip });
  return { relisted: copy, scheduledFor };
}
