import { buildPriceAdviceRequest, mockPriceAdvice } from "@selio/ai";
import {
  STOCK_ARTICLE_TYPES, stockRuleLabel, STOCK_HEAVY_WAITING, VINTED_PRICE_CHANGES_OPEN, STOCK_PRICE_DATA_NOTICE, stockEvent, stockEventQuery,
  type InventoryItem, type MarketplaceConnection, type Order, type Page, type StockAutopilotOverview, type StockAutopilotSettings, type StockEvent, type StockEventQuery, type StockRunSummary, type StockTypeRow, type StockAudience,
} from "@selio/contracts";
import {
  articleTypeOf, audienceOf, inAccountScope, ruleAudienceFor, checkStockSettings, effectiveRules, evaluateStockItems, isAutomatable, localDayKey, manualPlan, newId, planRepublications, recipeViews, roundOffer, daysOnline, republicationPlan, resolveRecipe, scoreListing,
  type RepublishPlan, type StockItemHistory, type StockMarketRef,
} from "@selio/domain";

/**
 * Gestion de stock intelligente dans la démonstration : mêmes fonctions pures que le serveur (@selio/domain).
 * Rien ne touche Vinted : republier ou changer un prix sur Vinted est une action lourde, jamais ouverte en
 * démonstration ; les décisions restent « En attente » dans le journal, comme sur un serveur qui ne l'a pas ouverte.
 */

export interface DemoStockInput {
  settings: StockAutopilotSettings;
  /** Comptes concernés (automation.scopes.stock) : vide = tous les comptes. */
  scope: readonly string[];
  republishAfterDays: number;
  timezone: string;
  items: InventoryItem[];
  orders: Order[];
  connections: MarketplaceConnection[];
  events: StockEvent[];
  now: Date;
}

/** Fourchette de marché : ventes comparables de même marque et catégorie (quantiles), à partir de 2 ventes. */
function marketRefs(items: readonly InventoryItem[], orders: readonly Order[]): Map<string, StockMarketRef> {
  const byId = new Map(items.map((i) => [i.id, i]));
  const sales = orders.filter((o) => o.status !== "cancelled" && o.status !== "refunded").map((o) => ({ item: o.itemId ? byId.get(o.itemId) : undefined, cents: o.salePriceCents })).filter((s) => s.item);
  const q = (arr: number[], p: number) => arr[Math.min(arr.length - 1, Math.floor(p * (arr.length - 1)))]!;
  const out = new Map<string, StockMarketRef>();
  for (const i of items) {
    if (!i.brand) continue;
    const same = sales.filter((s) => s.item!.brand?.toLowerCase() === i.brand!.toLowerCase() && s.item!.category === i.category).map((s) => s.cents).sort((a, b) => a - b);
    if (same.length >= 2) out.set(i.id, { p25: q(same, 0.25), p50: q(same, 0.5), p75: q(same, 0.75) });
  }
  return out;
}

export function demoStockOverview(input: DemoStockInput): StockAutopilotOverview {
  const { settings, republishAfterDays: base, now } = input;
  const listed = input.items.filter((i) => i.status === "listed" && inAccountScope(input.scope, i.connectionId));
  const rows = new Map<string, StockTypeRow>();
  // Une ligne par type et par public (Jean · Homme, Jean · Femme) : seulement ce qui est dans le dressing ou réglé.
  const rowFor = (type: (typeof STOCK_ARTICLE_TYPES)[number], audience: StockAudience | null): StockTypeRow => {
    const key = `${type}:${audience ?? ""}`;
    const existing = rows.get(key);
    if (existing) return existing;
    const r = effectiveRules(settings, base, type, audience);
    const row: StockTypeRow = { type, audience, label: stockRuleLabel(type, audience), listed: 0, due: 0, republishAfterDays: r.republishAfterDays, dropAfterDays: r.dropAfterDays, dropRate: r.dropRate, raise: r.raise, custom: r.custom };
    rows.set(key, row);
    return row;
  };
  let toRepublish = 0;
  for (const i of listed) {
    const row = rowFor(articleTypeOf(i), ruleAudienceFor(settings, articleTypeOf(i), audienceOf(i)));
    row.listed++;
    if (scoreListing(i, { now, republishAfterDays: row.republishAfterDays }).republishDue) { row.due++; toRepublish++; }
  }
  for (const t of settings.byType) rowFor(t.type, t.audience ?? null);
  const open = input.events.filter((e) => e.status === "planned" || e.status === "waiting");
  const since = now.getTime() - 7 * 86_400_000;
  const lastRun = input.events.find((e) => e.kind === "run") ?? null;
  return {
    settings,
    republishAfterDays: base,
    heavyActionsEnabled: false,
    types: [...rows.values()].sort((a, b) => STOCK_ARTICLE_TYPES.indexOf(a.type) - STOCK_ARTICLE_TYPES.indexOf(b.type) || (a.audience ?? "").localeCompare(b.audience ?? "")),
    missing: checkStockSettings({ settings, listed, sellingAccounts: input.connections.filter(isAutomatable).length, executors: 0, heavyActionsEnabled: false, withMarket: marketRefs(listed, input.orders).size }),
    recipes: recipeViews({ saleDates: input.orders.filter((o) => o.status !== "cancelled" && o.status !== "refunded").map((o) => o.createdAt), timezone: input.timezone }),
    sampleItem: [...listed].sort((a, b) => b.photos.length - a.photos.length)[0] ?? null,
    counts: { listed: listed.length, toRepublish, planned: open.filter((e) => e.status === "planned").length, waiting: open.filter((e) => e.status === "waiting").length, doneLast7Days: input.events.filter((e) => e.status === "done" && e.itemId && new Date(e.createdAt).getTime() >= since).length },
    lastRunAt: lastRun?.createdAt ?? null,
    priceNotice: STOCK_PRICE_DATA_NOTICE,
  };
}

function ev(now: string, orgId: string, e: Partial<StockEvent> & Pick<StockEvent, "kind" | "status" | "title">): StockEvent {
  return stockEvent.parse({ id: newId(), orgId, itemId: null, reason: "", fromCents: null, toCents: null, scheduledFor: null, executedAt: null, jobId: null, dedupeKey: null, detail: {}, createdAt: now, updatedAt: now, ...e });
}

const TITLE = { republish: "Republication", price_drop: "Baisse de prix", price_raise: "Hausse de prix" } as const;

/** Passage du moteur dans la démonstration : ajoute les décisions au journal (en tête), toutes « En attente ». */
export function demoRunStock(input: DemoStockInput & { orgId: string; trigger: "manual" | "settings" }): { events: StockEvent[]; summary: StockRunSummary } {
  const { settings, now, orgId } = input;
  const iso = now.toISOString();
  const tz = input.timezone;
  const events = [...input.events];
  const summary: StockRunSummary = { evaluated: 0, created: 0, planned: 0, waiting: 0, skipped: 0, cancelled: 0, reconciled: 0 };
  const byId = new Map(input.items.map((i) => [i.id, i]));
  const add = (e: StockEvent) => events.unshift(e);
  const has = (key: string) => events.some((e) => e.dedupeKey === key);
  // Décisions ouvertes : annulées si la gestion est coupée ou l'annonce n'est plus en vente.
  for (const e of events) {
    if (e.status !== "planned" && e.status !== "waiting") continue;
    const item = e.itemId ? byId.get(e.itemId) : undefined;
    if (!settings.enabled || !item || item.status !== "listed") {
      e.status = "cancelled";
      e.reason = `${e.reason} ${settings.enabled ? "Annulée : l'annonce n'est plus en vente." : "Annulée : gestion de stock intelligente coupée."}`.trim();
      e.updatedAt = iso;
      summary.cancelled++;
    }
  }
  if (!settings.enabled) return { events, summary };
  const listed = input.items.filter((i) => i.status === "listed" && inAccountScope(input.scope, i.connectionId));
  summary.evaluated = listed.length;
  const market = marketRefs(listed, input.orders);
  const history = new Map<string, StockItemHistory>();
  for (const e of events) {
    if (!e.itemId || !(e.status === "planned" || e.status === "waiting" || e.status === "done")) continue;
    const h = history.get(e.itemId) ?? { lastDropAt: null, lastRaiseAt: null, raiseBaseCents: null, republishPending: false };
    if (e.kind === "republish" && e.status !== "done") h.republishPending = true;
    if (e.kind === "price_drop" && (!h.lastDropAt || e.createdAt > h.lastDropAt)) h.lastDropAt = e.createdAt;
    if (e.kind === "price_raise") { if (!h.lastRaiseAt || e.createdAt > h.lastRaiseAt) h.lastRaiseAt = e.createdAt; if (e.fromCents !== null) h.raiseBaseCents = e.fromCents; }
    history.set(e.itemId, h);
  }
  const base = input.republishAfterDays;
  const scores = new Map(listed.map((i) => [i.id, scoreListing(i, { now, republishAfterDays: base }).score]));
  const decisions = evaluateStockItems(listed.map((item) => ({ item, market: market.get(item.id) ?? null, history: history.get(item.id) ?? { lastDropAt: null, lastRaiseAt: null, raiseBaseCents: null, republishPending: false } })), settings, { now, timezone: tz, baseRepublishAfterDays: base });
  const week = `w${Math.floor(now.getTime() / (7 * 86_400_000))}`;
  for (const d of decisions) {
    const item = byId.get(d.itemId)!;
    // Changements de prix sur Vinted fermés (D87), comme sur le serveur.
    if (d.kind !== "republish" && !VINTED_PRICE_CHANGES_OPEN) continue;
    if (d.status === "skip") {
      const key = `stock:skip:${d.kind}:${d.itemId}:${week}`;
      if (has(key)) continue;
      add(ev(iso, orgId, { kind: d.kind, status: "skipped", itemId: d.itemId, title: `${TITLE[d.kind]} écartée : ${item.title}`.slice(0, 300), reason: d.reason, fromCents: d.fromCents, dedupeKey: key, detail: { type: d.type, audience: d.audience, daysOnline: d.daysOnline } }));
      summary.skipped++;
    } else if (d.kind !== "republish" && !has(d.dedupeKey)) {
      add(ev(iso, orgId, { kind: d.kind, status: "waiting", itemId: d.itemId, title: `${TITLE[d.kind]} : ${item.title}`.slice(0, 300), reason: `${d.reason} ${STOCK_HEAVY_WAITING}`.slice(0, 1000), fromCents: d.fromCents, toCents: d.toCents, scheduledFor: iso, dedupeKey: d.dedupeKey, detail: { type: d.type, audience: d.audience, daysOnline: d.daysOnline } }));
      summary.created++; summary.waiting++;
    }
  }
  const due = decisions.filter((d) => d.kind === "republish" && d.status === "act");
  if (due.length) {
    let plan: RepublishPlan | null;
    let recipe: ReturnType<typeof resolveRecipe>["recipe"] | null = null;
    if (settings.republish.mode === "manual") {
      plan = manualPlan(settings.republish.manual, { now, lastBatchAt: events.find((e) => e.kind === "republish")?.scheduledFor ?? null });
    } else {
      recipe = resolveRecipe(settings.republish.recipeId, { saleDates: input.orders.map((o) => o.createdAt), timezone: tz }).recipe;
      plan = recipe;
    }
    if (plan) {
      const perDay = new Map<string, number>();
      for (const e of events) if ((e.status === "planned" || e.status === "waiting") && e.kind === "republish" && typeof e.detail.dayKey === "string") perDay.set(e.detail.dayKey, (perDay.get(e.detail.dayKey) ?? 0) + 1);
      const slots = planRepublications(due.map((d) => { const i = byId.get(d.itemId)!; return { itemId: i.id, daysOnline: d.daysOnline, favorites: i.listingStats.favorites, views: i.listingStats.views, score: scores.get(i.id) }; }), plan, { now, timezone: tz, alreadyPlanned: (k) => perDay.get(k) ?? 0 });
      for (const slot of slots) {
        const d = due.find((x) => x.itemId === slot.itemId)!;
        if (has(d.dedupeKey)) continue;
        const item = byId.get(slot.itemId)!;
        const variant = republicationPlan(item, { now, republishAfterDays: base }).next;
        // Prix de la republication (D88) : décidé par l'IA (simulateur en démonstration), ou le même prix.
        let priceCents = item.listedPriceCents;
        let priceNote = "Même prix (prix décidé par l'IA désactivé).";
        if (settings.republish.aiPrice && item.listedPriceCents !== null) {
          const advice = demoPriceAdvice(item, now, market.get(item.id) ?? null);
          priceCents = Math.max(roundOffer(item.listedPriceCents * (1 - advice.republishDropPercent / 100)), item.floorPriceCents ?? 0, 100);
          priceNote = advice.republishDropPercent > 0 && priceCents < item.listedPriceCents ? `L'IA baisse le prix de ${advice.republishDropPercent} % : ${advice.reason}` : `L'IA garde le prix : ${advice.reason}`;
        }
        add(ev(iso, orgId, {
          kind: "republish", status: "waiting", itemId: item.id, title: `Republication : ${item.title}`.slice(0, 300),
          reason: `${d.reason} ${recipe ? `Recette « ${recipe.name} »` : "Calendrier manuel"}. ${priceNote} Démonstration : rien n'est fait sur Vinted.`.slice(0, 1000),
          fromCents: item.listedPriceCents, toCents: priceCents, scheduledFor: slot.at, dedupeKey: d.dedupeKey,
          detail: { type: d.type, audience: d.audience, daysOnline: d.daysOnline, dayKey: slot.dayKey, variantId: variant?.id ?? null, recipeId: recipe?.id ?? null, priceCents },
        }));
        summary.created++; summary.waiting++;
      }
    }
  }
  add(ev(iso, orgId, {
    kind: "run", status: "done", title: input.trigger === "manual" ? "Passage lancé à la main" : "Passage après modification des réglages", executedAt: iso,
    reason: `${summary.evaluated} annonce(s) examinée(s) ; ${summary.created} décision(s) (${summary.waiting} en attente) ; ${summary.skipped} écartée(s) ; ${summary.cancelled} annulée(s). Démonstration : rien n'est fait sur Vinted.`,
    detail: { ...summary, day: localDayKey(now, tz) },
  }));
  return { events: events.slice(0, 1000), summary };
}

export function demoStockJournal(events: readonly StockEvent[], raw: StockEventQuery): Page<StockEvent> {
  const q = stockEventQuery.parse(raw ?? {});
  const list = events.filter((e) => (!q.kind || e.kind === q.kind) && (!q.status || e.status === q.status) && (!q.itemId || e.itemId === q.itemId));
  const start = (q.page - 1) * q.pageSize;
  return { items: list.slice(start, start + q.pageSize), total: list.length, page: q.page, pageSize: q.pageSize, pageCount: Math.max(1, Math.ceil(list.length / q.pageSize)) };
}


/** Analyse de prix de l'IA en démonstration : même requête que sur le serveur, rendue par le simulateur. */
export function demoPriceAdvice(item: InventoryItem, now: Date, market: { p25: number | null; p50: number | null; p75: number | null } | null) {
  return mockPriceAdvice(buildPriceAdviceRequest({
    item: { title: item.title, brand: item.brand, category: item.category, condition: item.condition, size: item.size },
    listedPriceCents: item.listedPriceCents ?? 0, floorPriceCents: item.floorPriceCents, purchasePriceCents: item.purchasePriceCents ?? null,
    daysOnline: daysOnline(item, now) ?? null, views: item.listingStats.views, favorites: item.listingStats.favorites, offers: item.listingStats.offers, republications: item.republications.length,
    market: market && market.p50 !== null ? { medianCents: market.p50, lowCents: market.p25 ?? market.p50, highCents: market.p75 ?? market.p50, count: 0 } : null,
  }).prompt);
}
