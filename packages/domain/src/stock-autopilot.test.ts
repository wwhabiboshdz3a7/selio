import { describe, expect, it } from "vitest";
import { stockAutopilotSettings, type StockAutopilotSettings } from "@selio/contracts";
import {
  SUGGESTED_REPUBLISH_DAYS, audienceOf, ruleAudienceFor,
  REPUBLISH_RECIPES, REPUBLISH_SAFETY, SALES_HOURS_MIN_SALES, articleTypeOf, buildDailyDigest, checkStockSettings, effectiveRules, evaluateStockItems, localInstant, manualPlan,
  DAY_MOMENTS_COUNT, DEFAULT_DAY_MOMENTS, bestDayMoments, windowsLabel, withoutPriceDrops, planRepublications, recipePrice, recipeViews, republishAfterDaysFor, resolveRecipe, stockDedupeKey, type StockItemInput,
} from "./stock-autopilot";
import { buildDressing } from "./dressing";
import { localParts } from "./time";
import { makeItem } from "./test-fixtures";

const NOW = new Date("2026-11-27T10:00:00Z"); // vendredi 11 h à Paris
const TZ = "Europe/Paris";
const on = (over: Partial<StockAutopilotSettings> = {}): StockAutopilotSettings => stockAutopilotSettings.parse({ enabled: true, ...over });
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const noHistory = { lastDropAt: null, lastRaiseAt: null, raiseBaseCents: null, republishPending: false };
const input = (over: Parameters<typeof makeItem>[0] = {}, extra: Partial<StockItemInput> = {}): StockItemInput => ({ item: makeItem(over), market: null, history: noHistory, ...extra });
const evaluate = (inputs: StockItemInput[], settings = on()) => evaluateStockItems(inputs, settings, { now: NOW, timezone: TZ, baseRepublishAfterDays: 7 });

describe("types d'article", () => {
  it("lit le titre (mot entier, pluriel) puis la catégorie", () => {
    expect(articleTypeOf({ title: "Doudoune Moncler noire", category: "men" })).toBe("doudoune");
    expect(articleTypeOf({ title: "Jogging Nike gris", category: "men" })).toBe("jogging");
    expect(articleTypeOf({ title: "Pull en laine Zara", category: "women" })).toBe("pull");
    expect(articleTypeOf({ title: "Sweat à capuche The North Face", category: "men" })).toBe("sweat");
    expect(articleTypeOf({ title: "Baskets Adidas Samba", category: "shoes" })).toBe("chaussures");
    expect(articleTypeOf({ title: "Lot de livres", category: "home" })).toBe("maison");
    expect(articleTypeOf({ title: "Pullman", category: "other" })).toBe("autre");
  });

  it("réglage par type, sinon réglage général", () => {
    const s = on({ byType: [{ type: "doudoune", audience: null, republishAfterDays: 14, dropAfterDays: null, dropRate: 0.1, raise: true }] });
    expect(effectiveRules(s, 7, "doudoune")).toMatchObject({ republishAfterDays: 14, dropAfterDays: 14, dropRate: 0.1, raise: true, custom: true });
    expect(effectiveRules(s, 7, "jogging")).toMatchObject({ republishAfterDays: 7, dropAfterDays: 14, dropRate: 0.05, raise: false, custom: false });
    expect(republishAfterDaysFor({ title: "Doudoune", category: "men" }, s, 7)).toBe(14);
  });
});

describe("décisions du jour", () => {
  it("rien quand la gestion est coupée", () => {
    expect(evaluateStockItems([input({ listedAt: daysAgo(30) })], stockAutopilotSettings.parse({}), { now: NOW, timezone: TZ, baseRepublishAfterDays: 7 })).toEqual([]);
  });

  it("republie selon le délai du type d'article", () => {
    const s = on({ byType: [{ type: "doudoune", audience: null, republishAfterDays: 14, dropAfterDays: null, dropRate: null, raise: null }, { type: "pull", audience: null, republishAfterDays: 3, dropAfterDays: null, dropRate: null, raise: null }] });
    const d = evaluate([
      input({ id: "a", title: "Doudoune Moncler", listedAt: daysAgo(10) }),
      input({ id: "b", title: "Pull Zara", listedAt: daysAgo(4) }),
      input({ id: "c", title: "Jogging Nike", listedAt: daysAgo(7) }),
      input({ id: "d", title: "Jogging Nike", listedAt: daysAgo(6) }),
    ], s).filter((x) => x.kind === "republish");
    expect(d.map((x) => x.itemId).sort()).toEqual(["b", "c"]);
    expect(d.every((x) => x.status === "act")).toBe(true);
  });

  it("jamais une annonce réservée, ni une republication déjà prévue", () => {
    expect(evaluate([input({ status: "reserved", listedAt: daysAgo(30) })])).toEqual([]);
    expect(evaluate([input({ listedAt: daysAgo(30), listingStats: { views: 10, favorites: 5, offers: 1, updatedAt: null } }, { history: { ...noHistory, republishPending: true } })]).filter((x) => x.kind === "republish")).toEqual([]);
  });

  it("baisse d'un pas après N jours sans activité, jamais sous le plancher", () => {
    const quiet = { views: 20, favorites: 1, offers: 0, updatedAt: null };
    const [drop] = evaluate([input({ listedAt: daysAgo(15), listedPriceCents: 4700, floorPriceCents: 4600, listingStats: quiet })]).filter((x) => x.kind === "price_drop");
    expect(drop).toMatchObject({ status: "act", fromCents: 4700, toCents: 4600 });
    const [normal] = evaluate([input({ listedAt: daysAgo(15), listedPriceCents: 6000, floorPriceCents: 3000, listingStats: quiet })]).filter((x) => x.kind === "price_drop");
    expect(normal).toMatchObject({ status: "act", toCents: 5700 });
    const [atFloor] = evaluate([input({ listedAt: daysAgo(15), listedPriceCents: 3000, floorPriceCents: 3000, listingStats: quiet })]).filter((x) => x.kind === "price_drop");
    expect(atFloor?.status).toBe("skip");
    expect(atFloor?.reason).toContain("plancher");
  });

  it("aucune baisse sans plancher, ni sous le bas des ventes comparables, ni avec activité", () => {
    const quiet = { views: 20, favorites: 0, offers: 0, updatedAt: null };
    const [noFloor] = evaluate([input({ listedAt: daysAgo(20), floorPriceCents: null, listingStats: quiet })]).filter((x) => x.kind === "price_drop");
    expect(noFloor).toMatchObject({ status: "skip", toCents: null });
    expect(noFloor?.reason).toContain("plancher manquant");
    const [low] = evaluate([input({ listedAt: daysAgo(20), listedPriceCents: 5000, listingStats: quiet }, { market: { p25: 5200, p50: 6000, p75: 7000 } })]).filter((x) => x.kind === "price_drop");
    expect(low?.status).toBe("skip");
    expect(evaluate([input({ listedAt: daysAgo(20), listingStats: { views: 20, favorites: 0, offers: 1, updatedAt: null } })]).filter((x) => x.kind === "price_drop")).toEqual([]);
    // Prix gérés par l'IA : dernière baisse il y a 2 jours, pas de nouvelle baisse (4 jours au moins) ; 5 jours, si.
    expect(evaluate([input({ listedAt: daysAgo(40), listingStats: quiet }, { history: { ...noHistory, lastDropAt: daysAgo(2) } })]).filter((x) => x.kind === "price_drop")).toEqual([]);
    expect(evaluate([input({ listedAt: daysAgo(40), listingStats: quiet }, { history: { ...noHistory, lastDropAt: daysAgo(5) } })]).filter((x) => x.kind === "price_drop" && x.status === "act")).toHaveLength(1);
  });

  it("hausse plafonnée (pas, total, haut du marché) et jamais sans référence de marché", () => {
    const hot = { views: 400, favorites: 12, offers: 0, updatedAt: null };
    const s = on({ priceRaise: { enabled: true, minFavorites: 8, minViews: 150, minDaysOnline: 3, rate: 0.05, maxTotalRate: 0.15, everyDays: 7 } });
    const [noMarket] = evaluate([input({ listedAt: daysAgo(5), listingStats: hot })], s).filter((x) => x.kind === "price_raise");
    expect(noMarket?.status).toBe("skip");
    const [ok] = evaluate([input({ listedAt: daysAgo(5), listedPriceCents: 6000, listingStats: hot }, { market: { p25: 5000, p50: 6500, p75: 9000 } })], s).filter((x) => x.kind === "price_raise");
    expect(ok).toMatchObject({ status: "act", fromCents: 6000, toCents: 6300 });
    const [market] = evaluate([input({ listedAt: daysAgo(5), listedPriceCents: 6000, listingStats: hot }, { market: { p25: 5000, p50: 6000, p75: 6100 } })], s).filter((x) => x.kind === "price_raise");
    expect(market?.toCents).toBe(6100);
    const [capped] = evaluate([input({ listedAt: daysAgo(5), listedPriceCents: 6900, listingStats: hot }, { market: { p25: 5000, p50: 6500, p75: 9000 }, history: { ...noHistory, raiseBaseCents: 6000, lastRaiseAt: daysAgo(8) } })], s).filter((x) => x.kind === "price_raise");
    expect(capped?.status).toBe("skip");
    expect(capped?.reason).toContain("plafond");
    // Prix gérés par l'IA coupés : aucune hausse. Baisse il y a 2 jours : pas de hausse (3 jours entre deux changements).
    expect(evaluate([input({ listedAt: daysAgo(5), listingStats: hot }, { market: { p25: 1, p50: 2, p75: 9000 } })], on({ priceAi: false })).filter((x) => x.kind === "price_raise")).toEqual([]);
    expect(evaluate([input({ listedAt: daysAgo(5), listingStats: hot }, { market: { p25: 1, p50: 2, p75: 9000 }, history: { ...noHistory, lastDropAt: daysAgo(2) } })]).filter((x) => x.kind === "price_raise")).toEqual([]);
  });

  it("clé d'idempotence : une décision par sorte, par annonce et par jour local", () => {
    const [d] = evaluate([input({ id: "x", listedAt: daysAgo(10) })]);
    expect(d?.dedupeKey).toBe(stockDedupeKey("republish", "x", "2026-11-27"));
    const later = evaluateStockItems([input({ id: "x", listedAt: daysAgo(10) })], on(), { now: new Date(NOW.getTime() + 3_600_000), timezone: TZ, baseRepublishAfterDays: 7 });
    expect(later[0]?.dedupeKey).toBe(d?.dedupeKey);
  });

  it("prix de recette : ajustement borné par le plancher", () => {
    expect(recipePrice(6000, 5000, -0.05)).toBe(5700);
    expect(recipePrice(5100, 5000, -0.05)).toBe(5000);
    expect(recipePrice(6000, null, 0)).toBe(6000);
  });
});

describe("planning des republications", () => {
  const cands = Array.from({ length: 30 }, (_, i) => ({ itemId: `i${String(i).padStart(2, "0")}`, daysOnline: 30 - i, favorites: i, views: i * 10 }));

  it("heure locale exacte (fuseau, changement d'heure)", () => {
    const t = localInstant(NOW, TZ, 0, 19);
    expect(localParts(t, TZ)).toMatchObject({ hour: 19, minute: 0 });
    const summer = localInstant(new Date("2026-03-28T10:00:00Z"), TZ, 1, 19);
    expect(localParts(summer, TZ).hour).toBe(19);
  });

  it("créneaux, espacement et plafond de la recette ; plus anciennes d'abord", () => {
    const r = REPUBLISH_RECIPES.find((x) => x.id === "soiree_semaine")!;
    const plan = planRepublications(cands, r, { now: NOW, timezone: TZ });
    expect(plan).toHaveLength(r.maxPerDay);
    expect(plan[0]!.itemId).toBe("i00");
    expect(localParts(new Date(plan[0]!.at), TZ).hour).toBe(19);
    for (let i = 1; i < plan.length; i++) expect(new Date(plan[i]!.at).getTime() - new Date(plan[i - 1]!.at).getTime()).toBeGreaterThanOrEqual(r.spacingMinutes * 60_000);
    expect(new Set(plan.map((p) => p.dayKey))).toEqual(new Set(["2026-11-27"]));
  });

  it("prochain jour avec un créneau, ordre des favoris, déjà prévu déduit", () => {
    const r = REPUBLISH_RECIPES.find((x) => x.id === "dimanche_soir")!;
    const plan = planRepublications(cands, { ...r, order: "most_favorites" }, { now: NOW, timezone: TZ, alreadyPlanned: () => 5 });
    expect(plan).toHaveLength(r.maxPerDay - 5);
    expect(plan[0]!.dayKey).toBe("2026-11-29");
    expect(plan[0]!.itemId).toBe("i29");
  });

  it("garde-fous fixes : 20 par jour au plus, 10 minutes au moins", () => {
    const plan = planRepublications(cands, { windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startHour: 8, endHour: 23 }], spacingMinutes: 1, maxPerDay: 100, order: "oldest_first" }, { now: NOW, timezone: TZ });
    expect(plan).toHaveLength(REPUBLISH_SAFETY.maxPerDay);
    expect(new Date(plan[1]!.at).getTime() - new Date(plan[0]!.at).getTime()).toBe(REPUBLISH_SAFETY.minSpacingMinutes * 60_000);
  });

  it("calendrier manuel : chaque semaine, ou tous les N jours depuis le dernier lot", () => {
    const manual = stockAutopilotSettings.parse({}).republish.manual;
    expect(manualPlan({ ...manual, frequency: "weekly", weekday: 2, hour: 20 }, { now: NOW, lastBatchAt: null })?.windows).toEqual([{ days: [2], startHour: 20, endHour: 22 }]);
    expect(manualPlan({ ...manual, frequency: "every_n_days", everyDays: 3 }, { now: NOW, lastBatchAt: daysAgo(1) })).toBeNull();
    expect(manualPlan({ ...manual, frequency: "every_n_days", everyDays: 3 }, { now: NOW, lastBatchAt: daysAgo(3) })).not.toBeNull();
  });

  it("9 recettes ; « selon nos données » seulement avec assez de ventes", () => {
    expect(REPUBLISH_RECIPES).toHaveLength(9);
    const views = recipeViews({ timezone: TZ, saleDates: [] });
    expect(views.filter((v) => v.evidence === "data")).toHaveLength(0);
    const sales = Array.from({ length: SALES_HOURS_MIN_SALES }, (_, i) => `2026-11-${String(2 + (i % 20)).padStart(2, "0")}T19:30:00Z`);
    const r = resolveRecipe("vos_heures", { timezone: TZ, saleDates: sales });
    expect(r.evidence).toBe("data");
    expect(r.recipe.windows[0]).toMatchObject({ startHour: 19, endHour: 21 });
    expect(recipeViews({ timezone: TZ, saleDates: sales }).filter((v) => v.evidence === "data").map((v) => v.id)).toEqual(["moments_journee", "vos_heures"]);
  });

  it("4 meilleurs moments de la journée : tous les jours, sans chevauchement, recommandés sans ventes", () => {
    expect(bestDayMoments([], TZ)).toBeNull();
    const fallback = resolveRecipe("moments_journee", { timezone: TZ, saleDates: [] });
    expect(fallback.evidence).toBe("recommended");
    expect(fallback.recipe.windows.map((w) => w.startHour)).toEqual([...DEFAULT_DAY_MOMENTS]);
    expect(fallback.recipe.windows.every((w) => w.days.length === 7)).toBe(true);
    // Ventes à 8 h, 13 h, 19 h et 21 h (heure de Paris en hiver = UTC + 1).
    const hours = [7, 12, 18, 20];
    const sales = Array.from({ length: 40 }, (_, i) => `2026-11-${String(2 + (i % 20)).padStart(2, "0")}T${String(hours[i % 4]).padStart(2, "0")}:30:00Z`);
    const m = bestDayMoments(sales, TZ)!;
    expect(m.windows).toHaveLength(DAY_MOMENTS_COUNT);
    const starts = m.windows.map((w) => w.startHour);
    for (let i = 1; i < starts.length; i++) expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(2);
    for (const h of [8, 13, 19, 21]) expect(m.windows.some((w) => w.startHour <= h && h < w.endHour)).toBe(true);
    expect(windowsLabel(m.windows)).toMatch(/^Tous les jours : /);
  });

  it("anciens réglages (calendrier manuel, relance avec petit prix) ramenés aux moments de la journée", () => {
    const old = stockAutopilotSettings.parse({ republish: { mode: "manual", recipeId: "relance_petit_prix" } });
    expect(withoutPriceDrops(old).republish).toMatchObject({ mode: "recipe", recipeId: "moments_journee" });
  });
});

describe("réglages manquants", () => {
  const base = { sellingAccounts: 1, executors: 0, heavyActionsEnabled: false, withMarket: 0 };
  it("rien quand la gestion est coupée", () => {
    expect(checkStockSettings({ ...base, settings: stockAutopilotSettings.parse({}), listed: [makeItem({ floorPriceCents: null })], sellingAccounts: 0 })).toEqual([]);
  });
  it("planchers, compte Vinted, délais par type, compte pour republier, références de marché", () => {
    const listed = [
      ...Array.from({ length: 3 }, () => makeItem({ title: "Doudoune", floorPriceCents: null })),
      ...Array.from({ length: 3 }, () => makeItem({ title: "T-shirt Nike" })),
    ];
    const keys = checkStockSettings({ ...base, settings: on({ priceRaise: { ...on().priceRaise, enabled: true } }), listed, sellingAccounts: 0 }).map((m) => m.key);
    expect(keys).toEqual(expect.arrayContaining(["no_vinted_account", "floor_prices", "no_thresholds", "no_market_data"]));
    const exec = checkStockSettings({ ...base, settings: on(), listed: [makeItem()], heavyActionsEnabled: true }).map((m) => m.key);
    expect(exec).toEqual(["no_executor"]);
    const floors = checkStockSettings({ ...base, settings: on(), listed })[0];
    expect(floors).toMatchObject({ key: "floor_prices", count: 3 });
    expect(checkStockSettings({ ...base, settings: on({ priceAi: false, republish: { ...on().republish, enabled: false }, priceDrop: { ...on().priceDrop, enabled: false } }), listed: [] }).map((m) => m.key)).toEqual(["nothing_enabled"]);
  });
});

describe("résumé du jour", () => {
  const empty = { orgName: "Boutique", dayLabel: "vendredi 27 novembre", stock: { republished: 0, dropped: 0, raised: 0, waiting: 4, planned: 2 }, autoReplies: 0, negotiations: 0, followUps: 0 };
  it("rien envoyé s'il ne s'est rien passé (l'attente ne compte pas)", () => {
    expect(buildDailyDigest(empty)).toBeNull();
  });
  it("phrases en français, totaux et pluriels", () => {
    const d = buildDailyDigest({ ...empty, stock: { republished: 6, dropped: 3, raised: 1, waiting: 0, planned: 0 }, autoReplies: 12, negotiations: 1, followUps: 0 })!;
    expect(d.total).toBe(23);
    expect(d.lines[0]).toBe("Aujourd'hui, la gestion de stock intelligente a republié 6 annonces, baissé 3 prix et monté 1 prix.");
    expect(d.lines).toContain("Réponses automatiques : 12.");
    expect(d.lines).toContain("Négociation : 1 réponse envoyée.");
    expect(d.subject).toBe("Votre journée : 6 republications, 4 prix ajustés et 13 réponses");
  });
});

describe("Dressing : délai de republication par type d'article", () => {
  it("le bloc « À republier » suit les délais de la gestion de stock", () => {
    const s = on({ byType: [{ type: "doudoune", audience: null, republishAfterDays: 14, dropAfterDays: null, dropRate: null, raise: null }] });
    const items = [makeItem({ id: "a", title: "Doudoune Moncler", listedAt: daysAgo(10) }), makeItem({ id: "b", title: "Pull Zara", listedAt: daysAgo(10) })];
    const d = buildDressing(items, [], { now: NOW, republishAfterDays: 7, republishAfterDaysFor: (i) => republishAfterDaysFor(i, s, 7) });
    expect(d.summary.toRepublish).toBe(1);
    expect(d.listings.find((l) => l.item.id === "a")!.performance.republishDue).toBe(false);
  });
});

describe("règles par catégorie : homme et femme séparés", () => {
  const settingsWith = (byType: unknown[]) => stockAutopilotSettings.parse({ enabled: true, byType });
  it("la règle « type + public » prime, puis la règle du type, puis le général", () => {
    const s = settingsWith([
      { type: "jean", audience: "women", republishAfterDays: 10 },
      { type: "jean", audience: null, republishAfterDays: 20, dropRate: 0.1 },
    ]);
    expect(effectiveRules(s, 7, "jean", "women")).toMatchObject({ republishAfterDays: 10, dropRate: 0.1, custom: true });
    expect(effectiveRules(s, 7, "jean", "men")).toMatchObject({ republishAfterDays: 20, custom: true });
    expect(effectiveRules(s, 7, "pull", "men")).toMatchObject({ republishAfterDays: 7, custom: false });
    expect(republishAfterDaysFor({ title: "Jean slim Levi's", category: "women" }, s, 7)).toBe(10);
    expect(republishAfterDaysFor({ title: "Jean slim Levi's", category: "men" }, s, 7)).toBe(20);
  });

  it("public d'après la catégorie ; doublon type + public refusé ; ligne de regroupement", () => {
    expect(audienceOf({ category: "men" })).toBe("men");
    expect(audienceOf({ category: "women" })).toBe("women");
    expect(audienceOf({ category: "home" })).toBeNull();
    expect(stockAutopilotSettings.safeParse({ byType: [{ type: "jean", audience: "men" }, { type: "jean", audience: "men" }] }).success).toBe(false);
    expect(stockAutopilotSettings.safeParse({ byType: [{ type: "jean", audience: "men" }, { type: "jean", audience: "women" }] }).success).toBe(true);
    expect(ruleAudienceFor(settingsWith([{ type: "jean", audience: null, republishAfterDays: 9 }]), "jean", "men")).toBeNull();
    expect(ruleAudienceFor(settingsWith([]), "jean", "men")).toBe("men");
    expect(SUGGESTED_REPUBLISH_DAYS.doudoune).toBe(7);
    expect(SUGGESTED_REPUBLISH_DAYS.jean).toBe(14);
  });
});
