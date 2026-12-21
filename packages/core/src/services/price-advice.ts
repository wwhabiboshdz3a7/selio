import { AI_PRICE_ADVICE_TTL_DAYS, priceAdviceOutput, type InventoryItem, type MarginRules, type Organization, type StoredPriceAdvice } from "@selio/contracts";
import { buildPriceAdviceRequest } from "@selio/ai";
import { daysOnline } from "@selio/domain";
import { repos, type Tx } from "@selio/db";
import type { OrgContext } from "../context";
import { runStructuredAi } from "./pricing";

/**
 * Prix décidé par l'IA (retour d'Ibrahim, D88) : pour UN article, l'IA analyse le prix face au marché, l'ancienneté,
 * les vues, les favoris, les offres et la marge, puis donne la baisse à la prochaine republication et la remise
 * maximale en négociation. Plus de barème fixe ni de pourcentage saisi à la main.
 * L'analyse est gardée sur l'article (`attributes.aiPricing`) et refaite au-delà de 3 jours ou si le prix change.
 * IA indisponible : null (la republication garde le prix, la négociation passe la main au vendeur).
 * Garde-fous fixes, quelle que soit la réponse : 30 % au plus à la republication, 40 % en négociation (règle de
 * Vinted), jamais sous le prix plancher (appliqué par les moteurs).
 */
export function cachedAdvice(item: InventoryItem, now: Date): StoredPriceAdvice | null {
  const a = item.attributes.aiPricing;
  if (!a || item.listedPriceCents === null || a.priceCents !== item.listedPriceCents) return null;
  return now.getTime() - new Date(a.at).getTime() <= AI_PRICE_ADVICE_TTL_DAYS * 86_400_000 ? a : null;
}

export async function priceAdviceTx(ctx: OrgContext, tx: Tx, item: InventoryItem, opts: { market?: { p25: number | null; p50: number | null; p75: number | null } | null; signal?: AbortSignal } = {}): Promise<StoredPriceAdvice | null> {
  const now = ctx.services.now();
  const cached = cachedAdvice(item, now);
  if (cached) return cached;
  if (item.listedPriceCents === null || item.listedPriceCents <= 0) return null;
  const m = opts.market;
  try {
    const res = await runStructuredAi(ctx.services, buildPriceAdviceRequest({
      item: { title: item.title, brand: item.brand, category: item.category, condition: item.condition, size: item.size },
      listedPriceCents: item.listedPriceCents,
      floorPriceCents: item.floorPriceCents,
      purchasePriceCents: item.purchasePriceCents ?? null,
      daysOnline: daysOnline(item, now) ?? null,
      views: item.listingStats.views,
      favorites: item.listingStats.favorites,
      offers: item.listingStats.offers,
      republications: item.republications.length,
      market: m && m.p50 !== null ? { medianCents: m.p50, lowCents: m.p25 ?? m.p50, highCents: m.p75 ?? m.p50, count: 0 } : null,
    }), opts.signal);
    const parsed = priceAdviceOutput.safeParse(res.data);
    if (!parsed.success) return null;
    const advice: StoredPriceAdvice = { ...parsed.data, reason: parsed.data.reason.slice(0, 400), at: now.toISOString(), priceCents: item.listedPriceCents };
    await repos.items.update(tx, item.id, { attributes: { ...item.attributes, aiPricing: advice } });
    return advice;
  } catch {
    return null;
  }
}

/**
 * Règles de négociation pour UN article (D88) : la remise maximale vient de l'analyse de l'IA, plus d'un barème.
 * - Remise IA désactivée : 0 % (Selio ne baisse jamais, il propose le prix affiché).
 * - IA indisponible : `unavailable`, l'offre est transmise au vendeur (aucune remise inventée).
 * Les garde-fous restent : prix plancher, marge minimale, 40 % au plus (règle de Vinted).
 */
export async function negotiationRulesTx(ctx: OrgContext, tx: Tx, org: Organization, item: InventoryItem): Promise<{ rules: MarginRules & { counterSteps?: readonly number[] }; advice: StoredPriceAdvice | null; unavailable: boolean }> {
  const nego = org.settings.automation.negotiation;
  if (!nego.aiDiscount) return { rules: { ...org.settings.margin, maxDiscountRate: 0 }, advice: null, unavailable: false };
  // Paliers réglés par le vendeur : remise maximale de la tranche de prix de l'article, contre-offres par paliers.
  if (nego.discountMode !== "ai") {
    const listed = item.listedPriceCents ?? 0;
    const band = [...nego.bands].sort((a, b) => (a.upToCents ?? Infinity) - (b.upToCents ?? Infinity)).find((b) => b.upToCents === null || listed <= b.upToCents) ?? nego.bands[nego.bands.length - 1]!;
    return { rules: { ...org.settings.margin, maxDiscountRate: band.marginRate, counterSteps: nego.steps }, advice: null, unavailable: false };
  }
  const advice = await priceAdviceTx(ctx, tx, item);
  if (!advice) return { rules: org.settings.margin, advice: null, unavailable: true };
  return { rules: { ...org.settings.margin, maxDiscountRate: advice.negotiationMaxPercent / 100 }, advice, unavailable: false };
}
