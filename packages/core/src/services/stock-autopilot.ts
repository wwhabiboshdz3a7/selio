import {
  STOCK_ARTICLE_TYPES, stockRuleLabel, STOCK_HEAVY_WAITING, VINTED_PRICE_CHANGES_OPEN, STOCK_PRICE_DATA_NOTICE, stockAutopilotUpdate, stockEventQuery,
  type InventoryItem, type Job, type Organization, type Page, type StockAutopilotOverview, type StockAutopilotSettings, type StockEvent, type StockRunSummary, type StockTypeRow, type StockAudience,
} from "@selio/contracts";
import { repos, type Tx } from "@selio/db";
import {
  applyVariant, articleTypeOf, inAccountScope, withoutPriceDrops, audienceOf, ruleAudienceFor, checkStockSettings, effectiveRules, evaluateStockItems, isAutomatable, localDayKey, manualPlan, newId, planRepublications, roundOffer, recipeViews,
  recordRepublication, republicationPlan, resolveRecipe, scoreListing, type RepublishCandidate, type RepublishPlan, type StockDecision, type StockItemHistory, type StockMarketRef,
} from "@selio/domain";
import { AppError, nowIso, requireAction, withOrg, type OrgContext, type Services } from "../context";
import { cloudSettings } from "./cloud";
import { updateItemTx } from "./items";
import { combineEstimate, loadPoolsTx, selectComparables } from "./pricing";
import { cachedAdvice, priceAdviceTx } from "./price-advice";
import { queueAutopilotRepublishTx } from "./extension-listing";

/**
 * Gestion de stock intelligente (« notre cycle de vie ») : réglages, passage quotidien du moteur, journal.
 *
 * Exécution : chaque décision « à faire » devient une tâche (`jobs`) de la MÊME forme que les actions manuelles
 * de l'extension (`listingAction` : republish, price_down, price_up ; `heavy: true` ; en attente d'un exécuteur
 * navigateur). Republier ou changer un prix SUR VINTED est une action lourde : tant que le serveur ne l'autorise
 * pas (CLOUD_HEAVY_ACTIONS, fermé par défaut), la tâche attend « en attente d'activation » et la décision est
 * « En attente » dans le journal. Le prix du stock Selio n'est changé qu'une fois l'action faite sur Vinted (les
 * deux prix ne divergent jamais) ; une republication faite est enregistrée sur l'article (variante utilisée).
 * À chaque passage, les décisions ouvertes sont rapprochées de leur tâche (faite, échouée, annulée).
 */

const SYSTEM_RULE_NAME = "Gestion de stock intelligente";
const HISTORY_DAYS = 180;

/** Réglages lus : baisse de prix automatique toujours neutralisée (retirée le 4 décembre 2026). */
function settingsOf(org: Organization): StockAutopilotSettings {
  return withoutPriceDrops(org.settings.stockAutopilot);
}

// ---------------------------------------------------------------- références de marché

/** Fourchette de marché par annonce : ventes comparables (Selio Track, ventes de l'organisation) et modèle de prix, sans IA. */
async function marketRefsTx(ctx: OrgContext, tx: Tx, items: readonly InventoryItem[]): Promise<Map<string, StockMarketRef>> {
  const out = new Map<string, StockMarketRef>();
  if (items.length === 0) return out;
  const pools = await loadPoolsTx(tx, items.map((i) => ({ brand: i.brand, category: i.category })));
  const pool = [...pools.sales, ...pools.references];
  const model = ctx.services.pricing?.model ?? null;
  for (const i of items) {
    const target = { title: i.title, brand: i.brand, category: i.category, size: i.size, condition: i.condition, color: i.attributes.colors[0] ?? null, material: i.attributes.material, photoCount: i.photos.length };
    const est = combineEstimate(target, selectComparables(target, pool, null), model);
    // Un modèle entraîné sur le simulateur ne fixe jamais un prix réel.
    if (est.p50 !== null && !(est.demo && est.comparableCount === 0)) out.set(i.id, { p25: est.p25, p50: est.p50, p75: est.p75 });
  }
  return out;
}

// ---------------------------------------------------------------- vue d'ensemble

async function executorsTx(tx: Tx): Promise<number> {
  const cloud = (await repos.cloudAccounts.list(tx)).filter((a) => a.status === "active" && a.hasSession).length;
  const ext = (await repos.extensionAutos.list(tx)).filter((a) => a.enabled && !a.pausedReason).length;
  return cloud + ext;
}

export function getOverview(ctx: OrgContext): Promise<StockAutopilotOverview> {
  return withOrg(ctx, async (tx) => {
    const org = await repos.orgs.byId(tx, ctx.orgId);
    const settings = settingsOf(org);
    const base = org.settings.dressing.republishAfterDays;
    const now = ctx.services.now();
    const items = await repos.items.all(tx);
    // Comptes concernés (sélecteur commun) : seules les annonces de ces comptes sont suivies.
    const scope = org.settings.automation.scopes.stock;
    const listed = items.filter((i) => i.status === "listed" && inAccountScope(scope, i.connectionId));
    const connections = await repos.connections.list(tx);
    const heavy = cloudSettings(ctx.services).heavyActions;
    const market = settings.priceRaise.enabled || settings.byType.some((t) => t.raise) ? await marketRefsTx(ctx, tx, listed) : new Map();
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
      const perf = scoreListing(i, { now, republishAfterDays: row.republishAfterDays });
      if (perf.republishDue) { row.due++; toRepublish++; }
    }
    for (const t of settings.byType) rowFor(t.type, t.audience ?? null);
    const open = await repos.stockEvents.open(tx);
    const since7 = new Date(now.getTime() - 7 * 86_400_000).toISOString();
    const doneLast7Days = (await repos.stockEvents.doneForItems(tx, since7)).length;
    const lastRun = (await repos.stockEvents.list(tx, { kind: "run", pageSize: 1 })).items[0] ?? null;
    const orders = await repos.orders.all(tx);
    const saleDates = orders.filter((o) => o.status !== "cancelled" && o.status !== "refunded").map((o) => o.createdAt);
    const sampleItem = [...listed].sort((a, b) => b.photos.length - a.photos.length)[0] ?? null;
    return {
      settings,
      republishAfterDays: base,
      heavyActionsEnabled: heavy,
      types: [...rows.values()].sort((a, b) => STOCK_ARTICLE_TYPES.indexOf(a.type) - STOCK_ARTICLE_TYPES.indexOf(b.type) || (a.audience ?? "").localeCompare(b.audience ?? "")),
      missing: checkStockSettings({ settings, listed, sellingAccounts: connections.filter(isAutomatable).length, executors: await executorsTx(tx), heavyActionsEnabled: heavy, withMarket: market.size }),
      recipes: recipeViews({ saleDates, timezone: org.settings.timezone }),
      sampleItem,
      counts: { listed: listed.length, toRepublish, planned: open.filter((e) => e.status === "planned").length, waiting: open.filter((e) => e.status === "waiting").length, doneLast7Days },
      lastRunAt: lastRun?.createdAt ?? null,
      priceNotice: STOCK_PRICE_DATA_NOTICE,
    };
  });
}

// ---------------------------------------------------------------- réglages

/** Enregistre les réglages (et le délai général du Dressing), les note au journal, puis relance le moteur. */
export async function updateSettings(ctx: OrgContext, raw: unknown): Promise<StockAutopilotOverview> {
  requireAction(ctx, "automations.write");
  const parsed = stockAutopilotUpdate.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", parsed.error.issues[0]?.message ?? "Réglages invalides", 400, parsed.error.flatten());
  const { republishAfterDays } = parsed.data;
  const settings = withoutPriceDrops(parsed.data.settings);
  const before = await ctx.services.db.withGlobal(async (tx) => {
    const org = await repos.orgs.byId(tx, ctx.orgId);
    const dressing = { ...org.settings.dressing, ...(republishAfterDays ? { republishAfterDays } : {}) };
    await repos.orgs.update(tx, ctx.orgId, { settings: { ...org.settings, dressing, stockAutopilot: settings } });
    return org.settings.stockAutopilot;
  });
  await withOrg(ctx, async (tx) => {
    const title = before.enabled !== settings.enabled ? (settings.enabled ? "Gestion de stock intelligente activée" : "Gestion de stock intelligente coupée") : "Réglages modifiés";
    await repos.stockEvents.add(tx, { kind: "settings", status: "done", title, reason: settingsSummary(settings, republishAfterDays), executedAt: nowIso(ctx), detail: { by: ctx.userId } });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "stock_autopilot.updated", targetType: "organization", targetId: ctx.orgId, meta: { enabled: settings.enabled }, ip: ctx.ip });
  });
  await runForOrg(ctx.services, ctx.orgId, { ctx, trigger: "settings" });
  return getOverview(ctx);
}

function settingsSummary(s: StockAutopilotSettings, base?: number): string {
  const parts = [
    `Republication ${s.republish.enabled ? (s.republish.mode === "recipe" ? `recette « ${resolveRecipe(s.republish.recipeId, { timezone: "UTC" }).recipe.name} »` : "calendrier manuel") : "coupée"}`,
    `hausse ${s.priceRaise.enabled ? `de ${Math.round(s.priceRaise.rate * 100)} % (+${Math.round(s.priceRaise.maxTotalRate * 100)} % au plus)` : "coupée"}`,
  ];
  if (base) parts.unshift(`republier après ${base} j`);
  if (s.byType.length) parts.push(`${s.byType.length} réglage(s) par type d'article`);
  return parts.join(" ; ") + ".";
}

export function listEvents(ctx: OrgContext, raw: unknown): Promise<Page<StockEvent>> {
  const q = stockEventQuery.safeParse(raw ?? {});
  if (!q.success) throw new AppError("validation", "Filtres invalides", 400, q.error.flatten());
  return withOrg(ctx, (tx) => repos.stockEvents.list(tx, q.data));
}

export async function runNow(ctx: OrgContext): Promise<StockRunSummary> {
  requireAction(ctx, "automations.write");
  return runForOrg(ctx.services, ctx.orgId, { ctx, trigger: "manual" });
}

// ---------------------------------------------------------------- passage du moteur

function systemCtx(services: Services, orgId: string): OrgContext {
  return { services, orgId, userId: "system", role: "owner", isOperator: true, ip: null };
}

const LISTING_ACTION = { republish: "republish", price_drop: "price_down", price_raise: "price_up" } as const;
const EVENT_TITLE = { republish: "Republication", price_drop: "Baisse de prix", price_raise: "Hausse de prix" } as const;

/** Tâche d'action lourde (même forme que les actions manuelles de l'extension), en attente d'un exécuteur. */
/** Analyses de prix par l'IA au plus par passage (les autres articles gardent leur prix jusqu'au passage suivant). */
const AI_ADVICE_MAX_PER_RUN = 25;

async function createHeavyJobTx(ctx: OrgContext, tx: Tx, d: { kind: StockDecision["kind"]; itemId: string; externalRef: string | null; targetPriceCents: number | null; scheduledFor: string; dedupeKey: string; heavy: boolean; extra?: Record<string, unknown> }): Promise<Job> {
  return repos.jobs.create(tx, {
    kind: "automation.evaluate", status: "queued", ruleId: null, runsIn: "browser", maxAttempts: 1, dedupeKey: d.dedupeKey,
    payload: { listingAction: LISTING_ACTION[d.kind], heavy: true, itemId: d.itemId, externalRef: d.externalRef, ruleName: SYSTEM_RULE_NAME, autopilot: true, waitingActivation: !d.heavy, ...(d.targetPriceCents !== null ? { targetPriceCents: d.targetPriceCents } : {}), ...(d.extra ?? {}) },
    // Jamais exécutée par le worker : aucune action sur Vinted côté serveur ; elle attend un exécuteur ouvert.
    result: { awaitingBrowser: true, note: d.heavy ? "Action lourde planifiée." : "En attente d'activation des actions lourdes." },
    scheduledFor: d.scheduledFor, createdAt: nowIso(ctx),
  });
}

/** Rapproche les décisions ouvertes de leur tâche : faite (prix du stock mis à jour, republication enregistrée), échouée, annulée. */
async function reconcileTx(ctx: OrgContext, tx: Tx, items: Map<string, InventoryItem>): Promise<{ reconciled: number; cancelled: number }> {
  let reconciled = 0, cancelled = 0;
  for (const ev of await repos.stockEvents.open(tx)) {
    if (ev.kind !== "republish" && ev.kind !== "price_drop" && ev.kind !== "price_raise") continue;
    const item = ev.itemId ? items.get(ev.itemId) : undefined;
    const job = ev.jobId ? await repos.jobs.byId(tx, ev.jobId).catch(() => null) : null;
    if (job?.status === "succeeded") {
      if (item && (ev.kind === "price_drop" || ev.kind === "price_raise") && ev.toCents !== null && item.listedPriceCents !== ev.toCents) {
        await updateItemTx(ctx, tx, item.id, { listedPriceCents: ev.toCents });
      }
      if (item && ev.kind === "republish") {
        const variantId = typeof ev.detail.variantId === "string" ? ev.detail.variantId : "v1";
        const plan = republicationPlan(item, { now: ctx.services.now() });
        const variant = plan.variants.find((v) => v.id === variantId);
        const patch = variant && ev.detail.refreshTitle === true ? applyVariant(item, variant) : {};
        const price = typeof ev.detail.priceCents === "number" ? { listedPriceCents: ev.detail.priceCents } : {};
        await updateItemTx(ctx, tx, item.id, { ...patch, ...price, ...recordRepublication(item, variantId, "auto", nowIso(ctx), newId()) });
      }
      await repos.stockEvents.update(tx, ev.id, { status: "done", executedAt: job.finishedAt ?? nowIso(ctx) });
      reconciled++;
    } else if (job && (job.status === "failed" || job.status === "skipped" || job.status === "cancelled")) {
      await repos.stockEvents.update(tx, ev.id, { status: job.status === "failed" ? "failed" : "cancelled", reason: `${ev.reason} ${job.error ?? ""}`.trim().slice(0, 1000) });
      reconciled++;
    } else if (!item || item.status !== "listed") {
      // Annonce vendue, réservée, retirée : la décision n'a plus lieu d'être.
      if (job && (job.status === "queued" || job.status === "awaiting_approval")) await repos.jobs.update(tx, job.id, { status: "cancelled" });
      await repos.stockEvents.update(tx, ev.id, { status: "cancelled", reason: `${ev.reason} Annulée : l'annonce n'est plus en vente.`.slice(0, 1000) });
      cancelled++;
    }
  }
  return { reconciled, cancelled };
}

async function cancelAllOpenTx(tx: Tx, why: string, only?: (ev: StockEvent) => boolean): Promise<number> {
  let n = 0;
  for (const ev of await repos.stockEvents.open(tx)) {
    if (only && !only(ev)) continue;
    const job = ev.jobId ? await repos.jobs.byId(tx, ev.jobId).catch(() => null) : null;
    if (job && (job.status === "queued" || job.status === "awaiting_approval")) await repos.jobs.update(tx, job.id, { status: "cancelled" });
    await repos.stockEvents.update(tx, ev.id, { status: "cancelled", reason: `${ev.reason} ${why}`.trim().slice(0, 1000) });
    n++;
  }
  return n;
}

function historyFor(events: readonly StockEvent[], open: readonly StockEvent[]): Map<string, StockItemHistory> {
  const map = new Map<string, StockItemHistory>();
  const get = (id: string) => map.get(id) ?? (map.set(id, { lastDropAt: null, lastRaiseAt: null, raiseBaseCents: null, republishPending: false }), map.get(id)!);
  for (const e of events) {
    if (!e.itemId) continue;
    const h = get(e.itemId);
    const at = e.executedAt ?? e.createdAt;
    if (e.kind === "price_drop" && (!h.lastDropAt || at > h.lastDropAt)) h.lastDropAt = at;
    if (e.kind === "price_raise") {
      if (!h.lastRaiseAt || at > h.lastRaiseAt) h.lastRaiseAt = at;
      if (h.raiseBaseCents === null && e.fromCents !== null) h.raiseBaseCents = e.fromCents;
    }
  }
  for (const e of open) {
    if (!e.itemId) continue;
    const h = get(e.itemId);
    if (e.kind === "republish") h.republishPending = true;
    // Une baisse ou une hausse encore ouverte compte comme faite : jamais deux décisions de prix empilées.
    if (e.kind === "price_drop" && (!h.lastDropAt || e.createdAt > h.lastDropAt)) h.lastDropAt = e.createdAt;
    if (e.kind === "price_raise") { if (!h.lastRaiseAt || e.createdAt > h.lastRaiseAt) h.lastRaiseAt = e.createdAt; if (h.raiseBaseCents === null && e.fromCents !== null) h.raiseBaseCents = e.fromCents; }
  }
  return map;
}

/** Semaine (clé) : une décision écartée n'est notée qu'une fois par semaine et par annonce. */
const weekKey = (now: Date) => `w${Math.floor(now.getTime() / (7 * 86_400_000))}`;

/**
 * Passage du moteur pour une organisation (worker chaque jour, enregistrement des réglages, « Lancer maintenant »).
 * Idempotent : une décision par sorte, par annonce et par jour ; une republication déjà prévue n'est pas reprévue.
 */
export async function runForOrg(services: Services, orgId: string, opts: { ctx?: OrgContext; trigger?: "daily" | "settings" | "manual" } = {}): Promise<StockRunSummary> {
  const ctx = opts.ctx ?? systemCtx(services, orgId);
  const heavy = cloudSettings(services).heavyActions;
  const summary: StockRunSummary = { evaluated: 0, created: 0, planned: 0, waiting: 0, skipped: 0, cancelled: 0, reconciled: 0 };
  return services.db.withOrg(orgId, async (tx) => {
    const org = await repos.orgs.byId(tx, orgId);
    const settings = settingsOf(org);
    const now = services.now();
    const tz = org.settings.timezone;
    const items = await repos.items.all(tx);
    const byId = new Map(items.map((i) => [i.id, i]));
    const rec = await reconcileTx(ctx, tx, byId);
    summary.reconciled = rec.reconciled;
    summary.cancelled = rec.cancelled;
    if (!settings.enabled) {
      summary.cancelled += await cancelAllOpenTx(tx, "Annulée : gestion de stock intelligente coupée.");
      return summary;
    }
    if ((await repos.automationState.get(tx)).globalPaused) return summary;
    const personal = new Set((await repos.connections.list(tx)).filter((c) => !isAutomatable(c)).map((c) => c.id));
    const scope = org.settings.automation.scopes.stock;
    const listed = items.filter((i) => i.status === "listed" && !(i.connectionId && personal.has(i.connectionId)) && inAccountScope(scope, i.connectionId));
    summary.evaluated = listed.length;
    // Changements de prix fermés (D87) : les décisions de prix encore ouvertes sont annulées.
    if (!VINTED_PRICE_CHANGES_OPEN) summary.cancelled += await cancelAllOpenTx(tx, "Annulée : Selio ne change pas les prix sur Vinted (décision du 5 décembre).", (ev) => ev.kind === "price_raise" || ev.kind === "price_drop");
    const market = await marketRefsTx(ctx, tx, listed);
    const open = await repos.stockEvents.open(tx);
    const history = historyFor(await repos.stockEvents.doneForItems(tx, new Date(now.getTime() - HISTORY_DAYS * 86_400_000).toISOString()), open);
    const base = org.settings.dressing.republishAfterDays;
    const scores = new Map(listed.map((i) => [i.id, scoreListing(i, { now, republishAfterDays: base }).score]));
    const decisions = evaluateStockItems(listed.map((item) => ({ item, market: market.get(item.id) ?? null, history: history.get(item.id) ?? { lastDropAt: null, lastRaiseAt: null, raiseBaseCents: null, republishPending: false }, score: scores.get(item.id) })), settings, { now, timezone: tz, baseRepublishAfterDays: base });
    const status = heavy ? "planned" : "waiting";
    const waitNote = heavy ? "" : ` ${STOCK_HEAVY_WAITING}`;

    // Décisions de prix (et décisions écartées, une fois par semaine).
    for (const d of decisions) {
      const item = byId.get(d.itemId)!;
      // Changements de prix sur Vinted fermés (D87) : aucune décision de prix n'est créée, même écartée.
      if (d.kind !== "republish" && !VINTED_PRICE_CHANGES_OPEN) continue;
      if (d.status === "skip") {
        const key = `stock:skip:${d.kind}:${d.itemId}:${weekKey(now)}`;
        if (await repos.stockEvents.byDedupe(tx, key)) continue;
        await repos.stockEvents.add(tx, { kind: d.kind, status: "skipped", itemId: d.itemId, title: `${EVENT_TITLE[d.kind]} écartée : ${item.title}`.slice(0, 300), reason: d.reason, fromCents: d.fromCents, dedupeKey: key, detail: { type: d.type, audience: d.audience, daysOnline: d.daysOnline } });
        summary.skipped++;
        continue;
      }
      if (d.kind === "republish") continue;
      if (await repos.stockEvents.byDedupe(tx, d.dedupeKey)) continue;
      const job = await createHeavyJobTx(ctx, tx, { kind: d.kind, itemId: d.itemId, externalRef: item.externalRef, targetPriceCents: d.toCents, scheduledFor: nowIso(ctx), dedupeKey: d.dedupeKey, heavy });
      await repos.stockEvents.add(tx, { kind: d.kind, status, itemId: d.itemId, title: `${EVENT_TITLE[d.kind]} : ${item.title}`.slice(0, 300), reason: (d.reason + waitNote).slice(0, 1000), fromCents: d.fromCents, toCents: d.toCents, scheduledFor: nowIso(ctx), jobId: job.id, dedupeKey: d.dedupeKey, detail: { type: d.type, audience: d.audience, daysOnline: d.daysOnline } });
      summary.created++;
      if (heavy) summary.planned++; else summary.waiting++;
    }

    // Republications : heures fixées par la recette (ou le calendrier manuel), plafond du jour.
    const due = decisions.filter((d) => d.kind === "republish" && d.status === "act");
    if (due.length > 0) {
      let plan: RepublishPlan | null;
      let recipe: ReturnType<typeof resolveRecipe>["recipe"] | null = null;
      if (settings.republish.mode === "manual") {
        const lastBatch = open.concat((await repos.stockEvents.list(tx, { kind: "republish", pageSize: 1 })).items).filter((e) => e.kind === "republish").map((e) => e.scheduledFor ?? e.createdAt).sort().pop() ?? null;
        plan = manualPlan(settings.republish.manual, { now, lastBatchAt: lastBatch });
      } else {
        const saleDates = (await repos.orders.all(tx)).filter((o) => o.status !== "cancelled" && o.status !== "refunded").map((o) => o.createdAt);
        recipe = resolveRecipe(settings.republish.recipeId, { saleDates, timezone: tz }).recipe;
        plan = recipe;
      }
      if (plan) {
        const perDay = new Map<string, number>();
        for (const e of open) if (e.kind === "republish" && typeof e.detail.dayKey === "string") perDay.set(e.detail.dayKey, (perDay.get(e.detail.dayKey) ?? 0) + 1);
        const candidates: RepublishCandidate[] = due.map((d) => { const i = byId.get(d.itemId)!; return { itemId: i.id, daysOnline: d.daysOnline, favorites: i.listingStats.favorites, views: i.listingStats.views, score: scores.get(i.id) }; });
        let aiCalls = 0;
        for (const slot of planRepublications(candidates, plan, { now, timezone: tz, alreadyPlanned: (k) => perDay.get(k) ?? 0 })) {
          const d = due.find((x) => x.itemId === slot.itemId)!;
          if (await repos.stockEvents.byDedupe(tx, d.dedupeKey)) continue;
          const item = byId.get(slot.itemId)!;
          const variant = republicationPlan(item, { now, republishAfterDays: base }).next;
          // Prix de la republication (D88) : décidé par l'IA pour CET article (analyse gardée 3 jours), ou le même prix.
          let priceCents = item.listedPriceCents;
          let priceNote = "Même prix (prix décidé par l'IA désactivé).";
          if (settings.republish.aiPrice && item.listedPriceCents !== null) {
            const cached = cachedAdvice(item, now);
            const advice = cached ?? (aiCalls < AI_ADVICE_MAX_PER_RUN ? (aiCalls++, await priceAdviceTx(ctx, tx, item, { market: market.get(item.id) ?? null })) : null);
            if (advice) {
              const target = roundOffer(item.listedPriceCents * (1 - advice.republishDropPercent / 100));
              priceCents = Math.max(target, item.floorPriceCents ?? 0, 100);
              priceNote = advice.republishDropPercent > 0 && priceCents < item.listedPriceCents ? `L'IA baisse le prix de ${advice.republishDropPercent} % : ${advice.reason}` : `L'IA garde le prix : ${advice.reason}`;
            } else priceNote = "Analyse de prix de l'IA indisponible pour l'instant : même prix.";
          }
          const title = variant && recipe?.refreshTitle ? variant.title : null;
          const extra = { variantId: variant?.id ?? null, recipeId: recipe?.id ?? null, refreshTitle: recipe?.refreshTitle ?? false, rotatePhotos: recipe?.rotatePhotos ?? false };
          // Republication ouverte : la copie part par l'extension (puis l'ancienne annonce est supprimée).
          const job = (heavy ? await queueAutopilotRepublishTx(tx, item, { scheduledFor: slot.at, dedupeKey: d.dedupeKey, priceCents: priceCents !== item.listedPriceCents ? priceCents : null, title, extra }) : null)
            ?? await createHeavyJobTx(ctx, tx, { kind: "republish", itemId: item.id, externalRef: item.externalRef, targetPriceCents: priceCents !== item.listedPriceCents ? priceCents : null, scheduledFor: slot.at, dedupeKey: d.dedupeKey, heavy: false, extra });
          const sent = job.payload.extAuto === true;
          const how = recipe ? `Recette « ${recipe.name} »` : "Calendrier manuel";
          const blocked = heavy && !sent ? " En attente : l'annonce n'est pas reliée à un compte Vinted (ou pas encore sur Vinted)." : waitNote;
          await repos.stockEvents.add(tx, {
            kind: "republish", status: sent ? "planned" : "waiting", itemId: item.id, title: `Republication : ${item.title}`.slice(0, 300), reason: `${d.reason} ${how}. ${priceNote}${blocked}`.slice(0, 1000),
            fromCents: item.listedPriceCents, toCents: priceCents, scheduledFor: slot.at, jobId: job.id, dedupeKey: d.dedupeKey, detail: { type: d.type, audience: d.audience, daysOnline: d.daysOnline, dayKey: slot.dayKey, ...extra, priceCents },
          });
          summary.created++;
          if (sent) summary.planned++; else summary.waiting++;
        }
      }
    }
    const runKey = opts.trigger === "daily" ? `stock:run:${localDayKey(now, tz)}` : null;
    if ((summary.created > 0 || summary.cancelled > 0 || opts.trigger === "manual" || opts.trigger === "daily") && !(runKey && (await repos.stockEvents.byDedupe(tx, runKey)))) {
      await repos.stockEvents.add(tx, {
        kind: "run", status: "done", title: opts.trigger === "manual" ? "Passage lancé à la main" : opts.trigger === "settings" ? "Passage après modification des réglages" : "Passage quotidien",
        reason: `${summary.evaluated} annonce(s) examinée(s) ; ${summary.created} décision(s) (${summary.planned} prévue(s), ${summary.waiting} en attente) ; ${summary.skipped} écartée(s) ; ${summary.cancelled} annulée(s).`,
        executedAt: nowIso(ctx), dedupeKey: runKey, detail: { ...summary },
      });
    }
    return summary;
  });
}
