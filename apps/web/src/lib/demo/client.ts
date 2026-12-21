import type { AccountingBook } from "@selio/contracts";
import { REAL_TESTS_MAX_MINUTES, type RealTestRunView, type RealTestsLaunchInput, type RealTestsOverview } from "@selio/contracts";
import { CLOSED_RULE_KINDS, CLOSED_RULE_MESSAGE } from "@selio/contracts";
import type { WebSearchAnswer } from "@selio/contracts";
import type { AccountHealthView } from "@selio/contracts";
import { accountHealth, buildAccountingBook, purchasesCsv, receiptsCsv, relistDecision, replaceRelisted, withoutPriceDrops } from "@selio/domain";
import {
  type AiRequest, type AuditLog, type AutomationRule, type AutomationRuleCreate, type BulkItemAction, type ConnectionCreate, type ConnectionTestResult, type Conversation, type ConversationQuery, type Customer, type CustomerCreate, type CustomerQuery, type CustomerUpdate, type ExtensionToken, type InventoryEvent, type InventoryItem, type InventoryItemCreate, type InventoryItemUpdate, type InventoryQuery, type Job, type JobQuery, type MarketplaceConnection, type Membership, type Message, type Opportunity, type Order, type OrderCreate, type OrderQuery, type OrderStatus, type Organization, type OrgSettings, type Page, type Plan, type PurchaseRequest, type RadarSearch, type RadarSearchCreate, type Role, type Shipment, type Subscription, type UsageEvent, type User,
  type ListingDraft, type ListingGenerationInput, type ListingGenerationOutput, listingGenerationInput as listingGenerationInputSchema,
  automationRuleCreate as automationRuleCreateSchema, inventoryItemCreate as inventoryItemCreateSchema, inventoryItemUpdate as inventoryItemUpdateSchema, customerCreate as customerCreateSchema, orderCreate as orderCreateSchema, radarSearchCreate as radarSearchCreateSchema, orgSettings as orgSettingsSchema, connectionCreate as connectionCreateSchema, connectionUpdate as connectionUpdateSchema, type ConnectionUpdate,
} from "@selio/contracts";
import { AI_BUSY_MESSAGE, STUDIO_DROP_TTL_DAYS, studioDropCreate, type StudioDrop } from "@selio/contracts";
import {
  PERSONAL_ACCOUNT_SKIP, computeAccountStats, countsTowardQuota, isAutomatable, resolvePurchaseAccount, type AccountStats,
  analyzeMarket, applyVariant, autoBuyDecision, buildDashboard, buildDressing, canStillCancel, cancelableUntil, comparablesFromMarket, daysOnline, granularityFor, periodLabel, priceListingDraft, purchaseCost, recordRepublication, republicationPlan, type Comparable,
  ItemTransitionError, OrderTransitionError, breakdownBy, canChangeItemStatus, comparablesFromSales, daysInStock, diffItem, estimateResale, evaluateOffer, extractOfferCents, gateRule, itemStatusForOrder, jobDedupeKey, newId, orderDedupeKey, orderMargin, periodFromPreset, previousPeriod, purchaseOutcome, rankOpportunities, renderTemplate, runPurchaseChecks, salesKpis, salesSeries, sanitizeUntrustedText, scanForInjection, scoreOpportunity, stockKpis, transitionOrder, toCsv, EXPORT_HEADERS, inventoryToCsvRow, nextSku, seededRandom, hashString, localDayKey, type NegotiationResult, type PeriodPreset,
} from "@selio/domain";
import { getConnector, describeConnectors } from "@selio/connectors";
import { AIService, MockAIProvider, counterOfferWording } from "@selio/ai";
import { buildDemoState } from "@selio/demo-data";
import type { ConnectionListingCount, ItemChannelsMap, ItemListing, ItemListingCreate, ItemListingUpdate, MarkSoldOnInput, SalesChannel, StockSyncOverview } from "@selio/contracts";
import { demoAddListing, demoDeleteListing, demoItemChannels, demoListingCounts, demoListings, demoStockSync, demoSyncAfterSale, demoUpdateListing, parseSoldOn, type DemoChannelsHolder } from "./channels";
import { DEAL_ENTRIES, LocalDemoStorage, buildMarketObservations, type DemoState, type DemoStorage } from "@selio/demo-data";
import { PLAN_QUOTAS } from "@selio/demo-data";
import { DataError, type AdminOrgUsage, type AdminOverview, type AdminUsageReport, type AnalyticsData, type AnalyticsFilters, type AutoBuyRunResult, type AutomationState, type CheckoutOutcome, type DressingData, type DressingQuery, type MarketData, type MarketQuery, type ConversationDetail, type CustomerTimeline, type DataClient, type OverviewData, type ServiceStatus, type Session, type SuggestionResult, type UsageSummary } from "../data/types";
import type { AiHealthData, LearnedStudioRules, MarkSoldOnResult, OrgPlan, StudioDraftInput } from "../data/types";
import { effectiveAiQuota, summarizeAiRequests } from "@selio/domain";
import { PLANS, PLAN_LABELS, TRIAL_DAYS, buildUsageCounter, quotasForPlan, type PaidPlan, type PlanQuotas, type TrialDays, type UsageCounter } from "@selio/contracts";
import { CARD_VERIFICATION_AMOUNT_CENTS, DATA_RETENTION_DAYS_AFTER_END, DEFAULT_VAT_RATE, PAID_PLANS, invoiceAmounts, type BillingCycle, type Invoice, type InvoiceView } from "@selio/contracts";
import { CYCLE_LABELS, addCycle, inTrial as trialRunning, isRunning, periodLabel as invoicePeriodLabel, planPriceCents } from "../billing";
import { advisorRequestInput, helpAskInput, type AdvisorRequest, type AdvisorRequestInput, type AdvisorRequestResult, type HelpAnswer } from "@selio/contracts";
import { can } from "@selio/domain";
import { botActionStatus, botForRuleKind, describeBots } from "@selio/domain";
import { CLOUD_ACTIVE_HOURS_DEFAULT, PURCHASE_STATUS_LABELS, RULE_KIND_LABELS, type BotAction, type BotId, type BotSummary, type ResponseStats } from "@selio/contracts";
import { normalizeReferralCode, type Photo } from "@selio/contracts";
import { PAYMENT_METHOD_KEYS, offerInvoiceLineLabel, offerMonthsPerInstallment, redemptionDiscountFor, type PaymentMethodKey, type PaymentMethodSettings, type CommercialOffer, type InvoiceExtraLine, type OfferInput, type OfferRedemption, type OfferUpdate, type PromoCheckResult, type PublicOffer } from "@selio/contracts";
import type { OfferDeleteResult, PromoApplyResult } from "../data/types";
import { LocalDemoOfferStore, createDemoOffer, demoBanners, demoCheckCode, updateDemoOffer, type DemoOfferStore } from "./offers";
import type { HealthDetailsView, ReferralView } from "../data/types";
import { demoHealthDetails, demoReferralCode } from "./team";
import { accountDetail, accountRow, extendTrialRecord, filterAccounts, grantRecord, growthOf, noteRecord, qualifyRecord, revokeRecord, seedDemoAdmin, type DemoAccountRecord, type DemoAdminState } from "./admin";
import { operatorCan, type OperatorCapability } from "@selio/domain";
import type { AdminAccountDetail, AdminAccountRow, AdminAccountsQuery, AdminAddToMyOrgInput, AdminGrantInput, AdminGrowth, AdminQualificationInput, CheckoutPreview, OperatorRole, ServerCapabilities } from "@selio/contracts";

/** Actions internes de Selio Admin, absentes du journal montré au client (même règle que le serveur). */
const isInternalAdminAction = (action: string) => ["admin.account_", "admin.access_", "admin.trial_"].some((p) => action.startsWith(p));
/** Actions montrées dans l'historique d'une fiche compte. */
const ADMIN_HISTORY_PREFIXES = ["admin.", "billing.", "referral.", "auth.register", "member."];
import { whiteLabelInput as whiteLabelInputSchema, type WhiteLabel, type WhiteLabelInput } from "@selio/contracts";
import {
  CLOUD_ACTION_KIND_LABELS, CLOUD_ACTION_LEVEL_LABELS, CLOUD_ACTION_STATUS_LABELS, CLOUD_CONSENT_TEXT, CLOUD_CONSENT_VERSION, CLOUD_LOGIN_TTL_MINUTES, CLOUD_PAUSE_REASON_LABELS, CLOUD_RUN_CODE_LABELS, CLOUD_SKIP_REASON_LABELS,
  cloudAcceptConsentInput, cloudJournalQuery, cloudUpdateSettingsInput, isVintedPauseReason,
  type CloudAccount, type CloudAction, type CloudActionLevel, type CloudAvailability, type CloudConsent, type CloudConsentView, type CloudSkipReason,
} from "@selio/contracts";
import type { Action } from "@selio/domain";
import type { CloudAccountView, CloudJournalFilters, CloudLoginStart } from "../data/types";
import { cloudAvailabilityFor } from "../cloud/availability";
import { currentConsentHash, seedDemoCloud, type DemoCloudState } from "./cloud";
import {
  OPPORTUNITY_STATUSES, RADAR_3DS_TIMEOUT_MINUTES, RADAR_AUTO_SHARED_ADDRESS_NOTICE, RADAR_LIVE_REQUIRES_CLOUD, RADAR_MAX_PRIORITY_SEARCHES,
  pushSubscriptionInput as pushSubscriptionInputSchema, radarSettings as radarSettingsSchema, radarSettingsUpdate as radarSettingsUpdateSchema,
  type PushSubscriptionInput, type PushSubscriptionView, type RadarSettings, type RadarSettingsUpdate,
} from "@selio/contracts";
import { isActiveAccount, suggestFloorPrice } from "@selio/domain";
import type { AutoBuyStatus, OpportunityDetail, PushConfig, PushTestResult, RadarAutoLock, RadarMetricsView, RadarRunResult, RadarSettingsResult, ResumeResult } from "../data/types";
import { RADAR_AUTO_LOCK_LABELS, canAddPriority, formatDuration, liveReadiness, searchIntervalSeconds, vintedListingUrl } from "../radar";
import { demoRadarMetrics, recordDemoRead, seedDemoRadar, withSearchDefaults, type DemoRadarState } from "./radar";
import {
  PRICE_METHOD_LABELS, PRICE_MODEL_MIN_REFERENCES, TRACK_DEMO_NOTICE, TRACK_LEGAL_NOTICE, TRACK_SALES_FEED_AGENCY_ONLY, TRACK_SOURCE_LABELS, TRACK_UNAVAILABLE_MESSAGE, priceEstimateInput as priceEstimateInputSchema, trackFilterCreate as trackFilterCreateSchema, trackFilterUpdate as trackFilterUpdateSchema,
  trackPhotoSearchInput as trackPhotoSearchInputSchema, trackScanInput as trackScanInputSchema,
  type PriceEstimate, type PriceEstimateInput, type TrackFilter, type TrackFilterCreate, type TrackFilterUpdate, type TrackPhotoSearch, type TrackPhotoSearchInput, type TrackSalesFeed, type TrackScan, type TrackScanInput,
} from "@selio/contracts";
import { MockAIProvider as PhotoReader, buildPhotoDescriptionRequest, validatePhotoDescription } from "@selio/ai";
import type { PricingModelView, StudioDraft, TrackTrendsView, TrackUsageView } from "../data/types";
import { buildTrackUsage } from "../track";
import { demoEstimate, demoModelStatus, demoPricingPool, explainDemoEstimate } from "./pricing";
import { NO_WORN_PROVIDER, isFromPrepInput, adjustToPrep, checkPrepareInput, demoPrepare, demoValidate, descriptionPhotoIds, prepById, prepFacts, seedDemoStudio, storePreps, type DemoStudioState, type DemoWornJob } from "./studio";
import { STUDIO_MODEL_MAX_PHOTOS, WORN_OVERAGE_UNIT_CENTS, generatorPhoto as generatorPhotoSchema, type GeneratorPhoto } from "@selio/contracts";
import type { StoredStudioPhoto, StudioGenerateFromPrepInput, StudioPrepAnswersInput, StudioPrepareOptions, StudioPrepareRequest, StudioPrepResultView, StudioPrepView, ValidatePrepResultView, WornPhotoRequestInput, WornPhotosView, WornPhotoView, WornPose } from "../data/types";
import { WORN_NIGHT_DEFAULT, inNightWindow, nextNightWindow } from "../studio/prep";
import { demoRunStock, demoStockJournal, demoStockOverview, type DemoStockInput } from "./stock";
import type { StockAutopilotOverview, StockAutopilotUpdate, StockEvent, StockEventQuery, StockRunSummary } from "@selio/contracts";
import { stockAutopilotUpdate } from "@selio/contracts";
import { republishAfterDaysFor } from "@selio/domain";
import { demoApplyMigration, demoBundles, demoConvertMigration, demoEndToEndMargins, demoImportMigrationFile, demoThresholds, planFollowUps } from "./selling";
import { recordMeasuredLimits, vintedLimitsStatus } from "@selio/domain";
import { vintedLimitsMeasurementInput, type MigrationApplyInput, type MigrationConvertInput, type MigrationFileInput, type VintedLimits, type VintedLimitsMeasurementInput } from "@selio/contracts";
import type { BundleSuggestionView, DeclarationThresholdsView, EndToEndMarginsView, MigrationApplyView, MigrationConversion, MigrationZipView, VintedLimitsRecordView, VintedLimitsView } from "../data/types";
import {
  filtersBulkInput as filtersBulkInputSchema, filtersImportInput as filtersImportInputSchema, migrationZipInput as migrationZipInputSchema,
  type FiltersBulkInput, type FiltersBulkResult, type FiltersExportFormat, type FiltersExportScope, type FiltersImportInput, type FiltersImportPreview, type FiltersImportResult, type MigrationZipInput,
} from "@selio/contracts";
import { ZipSafetyError, analyzeMigrationZip, botSettingsFields, buildFiltersExport, classifyFilterRows, decodeBase64Archive, filterCriteriaKey, filtersToCsv, parseFiltersFile, rowsToImportPayload, suggestMappingFromCandidates, type ParsedFiltersFile } from "@selio/domain";
import { buildSearchUrl, parseSearchUrl } from "@selio/connectors/vinted-adapter";
import { DEFAULT_ALERT_RULES, completeCriteria, demoAdminTrack, demoFilterAlerts, demoFingerprint, demoNicheScan, demoSalesFeed, demoTrends, seedDemoTrack, withReadTimes, type DemoTrackState } from "./track";
import { activityRecordInput as activityRecordInputSchema, adjustedPrice, type ActivityRecordInput, userPreferences as userPreferencesSchema, userPreferencesUpdate as userPreferencesUpdateSchema, type ActivityPage, type ActivityQuery, type ItemSummary, type UserPreferences, type UserPreferencesUpdate } from "@selio/contracts";
import { demoActivityPage, demoActivityRows } from "./activity";
import { trackAlertRules as trackAlertRulesSchema, trackManualPauseInput as trackManualPauseInputSchema, type TrackAdminStatus, type TrackAlertRulesInput, type TrackFilterAlerts, type TrackManualPauseInput } from "@selio/contracts";
import { demoPriceAdvice } from "./stock";

function paginate<T>(items: T[], page = 1, pageSize = 25): Page<T> {
  const total = items.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const p = Math.min(Math.max(1, page), pageCount);
  return { items: items.slice((p - 1) * pageSize, p * pageSize), total, page: p, pageSize, pageCount };
}

function norm(s: string | null | undefined): string {
  return (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

type Subsidiaries = Pick<UsageSummary, "studio" | "track" | "cloud">;

/**
 * Factures de la démonstration : rangées à côté de l'état partagé (`DemoState` ne les connaît pas),
 * persistées avec lui (le stockage enregistre l'objet entier) et absentes tant qu'aucun paiement
 * simulé n'a eu lieu.
 */
type DemoBillingState = DemoState & { invoices?: Invoice[] };
/** Essai de rôle de la démonstration (« voir comme… ») : rangé à côté de l'état partagé. */
type DemoRoleHolder = DemoState & { rolePreview?: Role | null };
/** Journal de la gestion de stock intelligente (démonstration ; absent des démos enregistrées avant elle). */
type DemoStockHolder = DemoState & { stockEvents?: StockEvent[] };
/** Selio Admin en démonstration : comptes d'exemple, qualification du compte de la démo, essai de rôle d'opérateur. */
type DemoAdminHolder = DemoState & { admin?: DemoAdminState; operatorRolePreview?: OperatorRole | null };
/** Selio Cloud de la démonstration : même principe, créé au premier accès (voir ./cloud.ts). */
type DemoCloudHolder = DemoState & { cloud?: DemoCloudState };
/** Mesures des limites de Vinted enregistrées dans la démonstration (comme la table negotiation_limits). */
type DemoLimitsHolder = DemoState & { vintedLimitsHistory?: VintedLimitsRecordView[] };
/** Correspondances de migration enregistrées par la conversion (comme migration_mappings) : une seule application chacune. */
type DemoMigrationHolder = DemoState & { migrationDrafts?: { id: string; mapping: MigrationConversion["mapping"]; status: "draft" | "applied" }[] };
/** Selio Radar de la démonstration (recherche « en direct » simulée, mesures fictives, abonnements) : voir ./radar.ts. */
type DemoRadarHolder = DemoState & { radar?: DemoRadarState };
/** Selio Track de la démonstration (filtres, scans, recherches par photo ; simulateur) : voir ./track.ts. */
type DemoTrackHolder = DemoState & { track?: DemoTrackState };
/** Selio Studio façon Kavis de la démonstration (préparations, base des références, photos portées) : voir ./studio.ts. */
type DemoStudioHolder = DemoState & { studio?: DemoStudioState };
/** Préférences par utilisateur (raccourcis de Selio Manager), comme la colonne users.preferences. */
type DemoPreferencesHolder = DemoState & { preferences?: Record<string, UserPreferences> };
/** Offre commerciale appliquée à l'organisation de démonstration (comme offer_redemptions) : une seule. */
type DemoOfferHolder = DemoState & { offerRedemption?: OfferRedemption | null };

export interface DemoClientOptions {
  /**
   * Verrou serveur de Radar Auto (RADAR_AUTO_ENABLED) simulé. Faux par défaut, comme sur le serveur :
   * la démonstration montre Radar Auto verrouillé. Vrai seulement dans les tests (comptes de l'équipe).
   */
  radarAutoServerEnabled?: boolean;
  /** Offres commerciales (globales, hors de l'espace de démonstration) : stockage local par défaut. */
  offerStore?: DemoOfferStore;
}

const isPaid = (plan: Plan | null | undefined): plan is PaidPlan => (PAID_PLANS as readonly string[]).includes(plan ?? "");
/** Identifiants fictifs du client et de la carte « enregistrée pour le marchand » (jamais une donnée de carte). */
const DEMO_CUSTOMER_ID = "cus_demo";
const DEMO_PAYMENT_METHOD_ID = "pm_demo_carte_enregistree";
const formatEurosFr = (cents: number): string => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(cents / 100);

/** Compteurs par filiale (même règle que `subsidiaryUsageFrom` côté serveur), filtres Track suivis compris. */
function subsidiaryUsage(month: Record<string, number>, quotas: PlanQuotas, cloudToday: number, trackFilters = 0): Subsidiaries {
  const n = (k: string) => month[k] ?? 0;
  return {
    studio: { listings: buildUsageCounter(n("studio.listing"), quotas.studioListingsPerMonth), wornPhotos: buildUsageCounter(n("studio.worn_photo"), quotas.wornPhotosPerMonth) },
    track: { scans: buildUsageCounter(n("track.scan"), quotas.trackScansPerMonth), photoSearches: buildUsageCounter(n("track.photo_search"), quotas.trackPhotoSearchesPerMonth), filtersFollowed: buildUsageCounter(trackFilters, quotas.trackFiltersFollowed) },
    cloud: { actions: buildUsageCounter(cloudToday, quotas.automationActionsPerDay), included: quotas.cloudIncluded },
  };
}

/** Compteurs surveillés pour l'alerte globale (les filtres Track suivis : une limite, pas une consommation du mois). */
function usageWatchList(counters: UsageSummary["counters"], s: Subsidiaries): UsageCounter[] {
  return [...Object.values(counters), s.studio.listings, s.studio.wornPhotos, s.track.scans, s.track.photoSearches, s.cloud.actions];
}

/** Ligne de la vue administrateur à partir des compteurs (même règle que `orgUsageFrom` côté serveur). */
function adminOrgUsage(base: Omit<AdminOrgUsage, "maxPercent" | "warning" | "exceeded">): AdminOrgUsage {
  // Un quota nul (fonction non incluse) et rien d'utilisé n'est pas un dépassement.
  const live = usageWatchList(base.counters, base).filter((c) => c.quota > 0 || c.used > 0);
  return { ...base, maxPercent: live.reduce((m, c) => Math.max(m, c.percent), 0), warning: live.some((c) => c.warning), exceeded: live.some((c) => c.exceeded) };
}

/**
 * Client de démonstration : applique les mêmes règles métier que le serveur
 * (packages/domain), persiste dans un stockage local et simule toute action
 * externe en la marquant `simulated`. Aucun appel réseau.
 */
export class DemoClient implements DataClient {
  readonly mode = "demo" as const;
  private state: DemoState | null;
  private readonly ai: AIService;
  private listeners = new Set<() => void>();
  private readonly offerStore: DemoOfferStore;

  constructor(private readonly storage: DemoStorage = new LocalDemoStorage(), private readonly clock: () => Date = () => new Date(), private readonly options: DemoClientOptions = {}) {
    this.state = storage.load();
    this.offerStore = options.offerStore ?? new LocalDemoOfferStore();
    // Une démo enregistrée avant l'arrivée d'un réglage (lots, situations, limites Vinted, seuils…) reçoit ses valeurs par défaut.
    if (this.state) this.state.org = { ...this.state.org, settings: orgSettingsSchema.parse(this.state.org.settings) };
    this.ai = new AIService({ provider: new MockAIProvider({ latencyMs: 250 }), concurrency: 2, maxPending: 20, circuitFailures: 3, circuitCooldownMs: 30_000, timeoutMs: 5000, allowFallback: true });
    // Toute valeur renvoyée est un instantané : l'état interne est muté en place, le cache de
    // requêtes ne doit jamais en partager les références (sinon les changements sont invisibles).
    return new Proxy(this, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (typeof value !== "function" || prop === "subscribe" || prop === "constructor") return value;
        return (...args: unknown[]) => {
          const result = (value as (...a: unknown[]) => unknown).apply(target, args);
          return result instanceof Promise ? result.then((v) => (v !== null && typeof v === "object" && !(v instanceof Blob) ? structuredClone(v) : v)) : result;
        };
      },
    });
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Deux onglets ouverts sur la démonstration : l'état enregistré par l'autre onglet est relu (au lieu d'être écrasé
   * au prochain enregistrement de celui-ci). `null` relu = démonstration effacée ailleurs (réinitialisation, suppression
   * de l'organisation). Les écrans se mettent à jour.
   */
  syncFromStorage(): void {
    // Onglet déconnecté : il le reste (une déconnexion faite ailleurs ne doit pas être annulée par une relecture).
    if (!this.state) return;
    const next = this.storage.load();
    if (next) next.org = { ...next.org, settings: orgSettingsSchema.parse(next.org.settings) };
    this.state = next;
    for (const l of this.listeners) l();
  }

  /** Déconnexion faite dans un autre onglet : cet onglet ferme aussi sa session (les données restent enregistrées). */
  forgetSession(): void {
    if (!this.state) return;
    this.state = null;
    for (const l of this.listeners) l();
  }

  // ---------- internes ----------
  private get s(): DemoState {
    if (!this.state) throw new DataError("unauthorized", "Session de démonstration absente", 401);
    return this.state;
  }
  private now(): string {
    return this.clock().toISOString();
  }
  private persist(): void {
    if (this.state) this.storage.save(this.state);
    for (const l of this.listeners) l();
  }
  private audit(action: string, targetType: string | null, targetId: string | null, meta: Record<string, unknown> = {}): void {
    this.s.audit.unshift({ id: newId(), orgId: this.s.org.id, actorUserId: this.s.user.id, action, targetType, targetId, meta, ip: null, createdAt: this.now() });
    if (this.s.audit.length > 500) this.s.audit.length = 500;
  }
  private usage(kind: UsageEvent["kind"], meta: Record<string, unknown> = {}): void {
    this.s.usage.unshift({ id: newId(), orgId: this.s.org.id, kind, quantity: 1, meta, createdAt: this.now() });
  }
  private session(): Session {
    const st = this.s;
    const membership = st.memberships.find((m) => m.userId === st.user.id)!;
    // Essai de rôle (démonstration) : l'application et les règles de la démo suivent ce rôle.
    const role = (st as DemoRoleHolder).rolePreview ?? membership.role;
    // Rôle d'opérateur (Selio Admin) : Marie est opératrice « tech » ; l'essai de rôle peut montrer « business ».
    const operatorRole: OperatorRole | null = st.user.isOperator ? ((st as DemoAdminHolder).operatorRolePreview ?? "tech") : null;
    const user: User = { ...st.user, isOperator: operatorRole !== null, operatorRole };
    return { mode: "demo", user, org: st.org, role, memberships: st.memberships.filter((m) => m.userId === st.user.id).map((m) => ({ ...m, orgName: st.org.name })) };
  }
  private itemById(id: string): InventoryItem {
    const it = this.s.items.find((i) => i.id === id);
    if (!it) throw new DataError("not_found", "Article introuvable", 404);
    return it;
  }
  private customerById(id: string): Customer {
    const c = this.s.customers.find((i) => i.id === id);
    if (!c) throw new DataError("not_found", "Client introuvable", 404);
    return c;
  }
  private convById(id: string): Conversation {
    const c = this.s.conversations.find((i) => i.id === id);
    if (!c) throw new DataError("not_found", "Conversation introuvable", 404);
    return c;
  }
  private orderById(id: string): Order {
    const o = this.s.orders.find((i) => i.id === id);
    if (!o) throw new DataError("not_found", "Commande introuvable", 404);
    return o;
  }
  private logEvent(itemId: string, kind: InventoryEvent["kind"], changes: InventoryEvent["changes"] = {}, note: string | null = null): void {
    this.s.itemEvents.unshift({ id: newId(), orgId: this.s.org.id, itemId, actorUserId: this.s.user.id, kind, changes, note, createdAt: this.now() });
  }
  private margin() {
    return this.s.org.settings.margin;
  }
  /** Compte « Achat » utilisé par les achats (jamais un compte Vente ou Perso). */
  private purchaseAccount(): MarketplaceConnection | null {
    return resolvePurchaseAccount(this.s.connections, this.s.org.settings.autoBuy.connectionId);
  }
  /** Comptes Perso : jamais utilisés par les automatisations. */
  private personalAccountIds(): Set<string> {
    return new Set(this.s.connections.filter((c) => !isAutomatable(c)).map((c) => c.id));
  }
  private lastOffer(conv: Conversation): { offerCents: number; evaluation: NegotiationResult } | null {
    const item = conv.itemId ? this.s.items.find((i) => i.id === conv.itemId) : null;
    const lastInbound = [...this.s.messages].filter((m) => m.conversationId === conv.id && m.direction === "inbound").sort((a, b) => a.createdAt.localeCompare(b.createdAt)).pop();
    if (!item || !lastInbound?.offerCents) return null;
    return { offerCents: lastInbound.offerCents, evaluation: evaluateOffer({ item, offerCents: lastInbound.offerCents, rules: this.negotiationRules(item), roundsSoFar: conv.negotiationRounds, now: this.clock() }) };
  }
  /** Ventes comparables : celles de l'atelier + celles observées sur le marché simulé. */
  private comparables(): Comparable[] {
    const own = comparablesFromSales(this.s.orders, new Map(this.s.items.map((i) => [i.id, i])));
    return [...own, ...comparablesFromMarket(this.market())];
  }
  private marketCache: { key: string; data: ReturnType<typeof buildMarketObservations> } | null = null;
  private market() {
    const key = this.s.seededAt;
    if (this.marketCache?.key !== key) this.marketCache = { key, data: buildMarketObservations(key) };
    return this.marketCache.data;
  }
  private spentToday(): number {
    const today = localDayKey(this.clock(), this.s.org.settings.timezone);
    return this.s.purchases.filter((x) => (x.status === "simulated" || x.status === "executed") && localDayKey(new Date(x.executedAt ?? x.createdAt), this.s.org.settings.timezone) === today).reduce((s, x) => s + x.maxPriceCents, 0);
  }
  private delay(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  // ---------- session ----------
  async getSession(): Promise<Session | null> {
    return this.state ? this.session() : null;
  }
  async login(input: { email: string; password: string }): Promise<Session> {
    await this.delay(200);
    if (!this.state) this.state = buildDemoState(this.clock());
    if (input.email.trim() && !/^demo$/i.test(input.password) && input.password !== "") {
      // En démo, tout mot de passe est accepté : on le dit clairement dans l'interface.
    }
    this.audit("auth.login", null, null, { mode: "demo" });
    this.persist();
    return this.session();
  }
  async register(input: { email: string; password: string; displayName: string; orgName: string; trialDays?: TrialDays; referralCode?: string; promoCode?: string }): Promise<Session> {
    await this.delay(200);
    this.state = buildDemoState(this.clock());
    this.state.user = { ...this.state.user, email: input.email, displayName: input.displayName };
    this.state.users[0] = this.state.user;
    this.state.org = { ...this.state.org, name: input.orgName, settings: { ...this.state.org.settings, onboarding: { completedSteps: ["account"], dismissed: false } } };
    // Essai de 14 jours, seule durée (même règle que le serveur : une ancienne valeur est ramenée à 14).
    // La carte sera enregistrée à l'inscription quand le paiement sera branché ; rien n'est débité avant la fin.
    const trialDays: TrialDays = TRIAL_DAYS;
    this.state.subscription = { ...this.state.subscription, plan: "pro", quotas: quotasForPlan("pro"), status: "trialing", cardOnFile: false, currentPeriodEnd: new Date(this.clock().getTime() + trialDays * 86_400_000).toISOString() };
    this.audit("auth.register", null, null, { mode: "demo", trialDays, requested: input.trialDays ?? trialDays });
    // Parrainage : jamais bloquant ; en démonstration, le code est seulement noté (aucune marraine réelle).
    const code = normalizeReferralCode(input.referralCode ?? "");
    if (code) this.audit("referral.code_noted", "organization", this.state.org.id, { code, simulated: true });
    // Code promo (offre commerciale) : jamais bloquant ; appliqué au premier paiement simulé.
    const promo = input.promoCode?.trim() ? this.redeemPromo(input.promoCode, null) : null;
    this.persist();
    const extra: Pick<Session, "referral" | "promo"> = {};
    if (input.referralCode?.trim()) {
      const message = code
        ? `Démonstration : le code de parrainage ${code} est noté, mais aucun mois offert n'est accordé (le parrainage n'est pas encore ouvert).`
        : "Ce code de parrainage n'a pas le bon format (6 lettres et chiffres) : il est ignoré, votre inscription continue.";
      extra.referral = { applied: false, reason: code ? "disabled" : "invalid_code", message };
    }
    if (promo) extra.promo = { applied: promo.applied, ...(promo.reason ? { reason: promo.reason } : {}), message: promo.applied ? promo.message : `${promo.message} Votre inscription continue.` };
    return { ...this.session(), ...extra };
  }
  async logout(): Promise<void> {
    if (this.state) this.audit("auth.logout", null, null, {});
    this.persist();
    this.state = null;
    for (const l of this.listeners) l();
  }
  async switchOrg(): Promise<Session> {
    return this.session();
  }
  /** Démonstration : aucun email ne part ; la réponse est la même qu'en connecté (rien n'est révélé sur le compte). */
  async requestPasswordReset(): Promise<void> {
    await this.delay(200);
    if (this.state) {
      this.audit("auth.password_reset_requested", null, null, { simulated: true });
      this.persist();
    }
  }
  /** Les liens reçus par email viennent d'une installation connectée : la démonstration n'en émet aucun et ne peut pas les honorer. */
  async resetPassword(): Promise<void> {
    await this.delay(200);
    throw new DataError("unavailable", "Indisponible en démonstration : ce lien vient d'une installation connectée. Passez en « Compte connecté » pour l'utiliser.", 409);
  }
  async acceptInvite(): Promise<Session> {
    await this.delay(200);
    throw new DataError("unavailable", "Indisponible en démonstration : ce lien vient d'une installation connectée. Passez en « Compte connecté » pour l'utiliser.", 409);
  }

  // ---------- organisation ----------
  async updateOrg(input: { name?: string; settings?: Partial<OrgSettings> }): Promise<Organization> {
    const st = this.s;
    const merged = orgSettingsSchema.parse({
      ...st.org.settings,
      ...(input.settings ?? {}),
      margin: { ...st.org.settings.margin, ...(input.settings?.margin ?? {}) },
      ai: { ...st.org.settings.ai, ...(input.settings?.ai ?? {}) },
      notifications: { ...st.org.settings.notifications, ...(input.settings?.notifications ?? {}) },
      buyerFees: { ...st.org.settings.buyerFees, ...(input.settings?.buyerFees ?? {}) },
      autoBuy: { ...st.org.settings.autoBuy, ...(input.settings?.autoBuy ?? {}) },
      dressing: { ...st.org.settings.dressing, ...(input.settings?.dressing ?? {}) },
      // Limites de Vinted : jamais par les réglages, seulement par une mesure enregistrée (comme le serveur).
      automation: { ...st.org.settings.automation, ...(input.settings?.automation ?? {}), vintedLimits: st.org.settings.automation.vintedLimits },
      retentionDays: { ...st.org.settings.retentionDays, ...(input.settings?.retentionDays ?? {}) },
      onboarding: { ...st.org.settings.onboarding, ...(input.settings?.onboarding ?? {}) },
      // Anciennes démos enregistrées sans réglage « pricing » : valeur par défaut (partage désactivé).
      pricing: { ...(st.org.settings.pricing ?? {}), ...(input.settings?.pricing ?? {}) },
    });
    st.org = { ...st.org, name: input.name?.trim() || st.org.name, settings: merged, updatedAt: this.now() };
    this.audit("org.updated", "organization", st.org.id, { fields: Object.keys(input.settings ?? {}) });
    this.persist();
    return st.org;
  }
  async listMembers() {
    return this.s.memberships.map((m) => ({ ...m, user: this.s.users.find((u) => u.id === m.userId)! }));
  }
  async inviteMember(input: { email: string; role: Role }) {
    const st = this.s;
    if (st.users.some((u) => u.email === input.email)) throw new DataError("conflict", "Cet utilisateur est déjà membre.", 409);
    if (st.memberships.length >= st.subscription.quotas.members) throw new DataError("quota_exceeded", `Quota de membres atteint (${st.subscription.quotas.members}).`, 402);
    const user: User = { id: newId(), email: input.email, displayName: input.email.split("@")[0]!, isOperator: false, createdAt: this.now() };
    const m: Membership = { id: newId(), orgId: st.org.id, userId: user.id, role: input.role, createdAt: this.now() };
    st.users.push(user);
    st.memberships.push(m);
    this.audit("member.invited", "membership", m.id, { role: input.role });
    this.persist();
    return { ...m, user };
  }
  async updateMemberRole(membershipId: string, role: Role): Promise<void> {
    const m = this.s.memberships.find((x) => x.id === membershipId);
    if (!m) throw new DataError("not_found", "Membre introuvable", 404);
    if (m.userId === this.s.user.id && role !== "owner") throw new DataError("validation", "Le propriétaire ne peut pas rétrograder son propre rôle.", 400);
    if ((role === "owner" || m.role === "owner") && this.session().role !== "owner") throw new DataError("forbidden", "Seul un propriétaire peut nommer ou changer un propriétaire.", 403);
    m.role = role;
    this.audit("member.role_changed", "membership", m.id, { role });
    this.persist();
  }
  async removeMember(membershipId: string): Promise<void> {
    const m = this.s.memberships.find((x) => x.id === membershipId);
    if (!m) throw new DataError("not_found", "Membre introuvable", 404);
    if (m.userId === this.s.user.id) throw new DataError("validation", "Vous ne pouvez pas vous retirer vous-même.", 400);
    if (m.role === "owner" && this.session().role !== "owner") throw new DataError("forbidden", "Seul un propriétaire peut retirer un propriétaire.", 403);
    this.s.memberships =this.s.memberships.filter((x) => x.id !== membershipId);
    this.audit("member.removed", "membership", membershipId, {});
    this.persist();
  }
  /** Essai de rôle : la démonstration se voit (et se comporte) avec ce rôle ; null revient au sien. */
  async previewRole(role: Role | null): Promise<Session> {
    const st = this.s as DemoRoleHolder;
    const own = st.memberships.find((m) => m.userId === st.user.id)!.role;
    st.rolePreview = role === null || role === own ? null : role;
    this.audit("demo.role_preview", "membership", null, { role: st.rolePreview });
    this.persist();
    return this.session();
  }
  /**
   * Parrainage de la démonstration : affiché en « proposition » (côté serveur, REFERRAL_ENABLED est faux par
   * défaut). Code fixe tiré de l'organisation, filleules d'exemple, aucun crédit réel.
   */
  async getReferral(): Promise<ReferralView> {
    if (!can(this.session().role, "org.update")) throw new DataError("forbidden", "Seuls le titulaire et les administrateurs voient le parrainage.", 403);
    const code = demoReferralCode(this.s.org.id);
    const origin = typeof window !== "undefined" && window.location?.origin ? window.location.origin : "";
    return {
      enabled: true,
      proposal: true,
      code,
      shareUrl: `${origin}/inscription?parrain=${code}`,
      referred: { pending: 1, qualified: 1, credited: 0, refused: 0 },
      creditsAvailable: 1,
      creditsConsumed: 0,
      referredBy: null,
    };
  }

  // ---------- offres commerciales (mêmes règles que le serveur, offres rangées hors de l'espace) ----------
  /** Applique un code à l'organisation de démonstration (une seule offre) ; un refus est rendu avec son message. */
  private redeemPromo(rawCode: string, plan: string | null): PromoApplyResult {
    const st = this.s as DemoOfferHolder;
    if (st.offerRedemption) return { applied: false, valid: false, reason: "already_applied", message: `Une offre est déjà appliquée à votre abonnement (« ${st.offerRedemption.name} ») : une seule offre à la fois. Écrivez-nous pour la changer.` };
    const list = this.offerStore.load();
    const found = demoCheckCode(list, rawCode, this.clock(), plan);
    if (!found.offer) return { applied: false, ...found.result };
    const offer = found.offer;
    this.offerStore.save(list.map((o) => (o.id === offer.id ? { ...o, redemptions: o.redemptions + 1, updatedAt: this.now() } : o)));
    const redemption: OfferRedemption = { id: newId(), orgId: st.org.id, offerId: offer.id, name: offer.name, code: offer.code, discountPercent: offer.discountPercent, discountCents: offer.discountCents, plans: [...offer.plans], durationMonths: offer.durationMonths, monthsRemaining: offer.durationMonths, createdAt: this.now(), updatedAt: this.now() };
    st.offerRedemption = redemption;
    this.audit("offer.applied", "offer_redemption", redemption.id, { offerId: offer.id, code: offer.code, simulated: true });
    return { ...found.result, applied: true, message: found.result.message.replace(/^Code (\S+) valable/, "Code $1 enregistré").replace(/\.$/, ", appliqué à vos prochains paiements."), redemption };
  }
  /** Ligne « Remise : … » d'une échéance simulée, et les mois restants après elle (null : aucune remise). */
  private demoDiscount(plan: PaidPlan, cycle: BillingCycle, priceCents: number): { line: InvoiceExtraLine; after: number | null } | null {
    const r = (this.s as DemoOfferHolder).offerRedemption;
    if (!r) return null;
    const d = redemptionDiscountFor(r, plan, cycle, priceCents);
    if (!d) return null;
    return { line: { kind: "discount", product: "offer_discount", label: offerInvoiceLineLabel(r.name, r.code), quantity: 1, unitCents: d.discountCents, amountCents: d.discountCents }, after: d.monthsRemainingAfter };
  }
  /** Sans session : le bandeau de la vitrine. Aucune offre tant qu'aucune n'a été créée dans l'admin démo. */
  async getOfferBanner(): Promise<PublicOffer[]> {
    return demoBanners(this.offerStore.load(), this.clock());
  }
  async checkPromoCode(input: { code: string; plan?: PaidPlan; cycle?: BillingCycle }): Promise<PromoCheckResult> {
    return demoCheckCode(this.offerStore.load(), input.code, this.clock(), input.plan ?? null, input.cycle === "yearly" ? "yearly" : "monthly").result;
  }
  async getOrgOffer(): Promise<OfferRedemption | null> {
    if (!can(this.session().role, "finances.read")) throw new DataError("finances_forbidden", "Votre rôle ne voit pas les finances.", 403);
    return (this.s as DemoOfferHolder).offerRedemption ?? null;
  }
  async applyPromoCode(input: { code: string; plan?: PaidPlan }): Promise<PromoApplyResult> {
    await this.delay(150);
    this.requireBillingManage();
    const sub = this.s.subscription;
    const plan = input.plan ?? (isPaid(sub.pendingPlan) ? sub.pendingPlan : (sub.status === "active" || sub.status === "past_due") && isPaid(sub.plan) ? sub.plan : null);
    const r = this.redeemPromo(input.code, plan);
    if (!r.applied) throw new DataError(r.reason === "already_applied" ? "conflict" : "promo_refused", r.message, r.reason === "already_applied" ? 409 : 400, { reason: r.reason });
    this.persist();
    return r;
  }
  private requireOffersOperator(): void {
    if (!this.s.user.isOperator) throw new DataError("forbidden", "Accès réservé aux opérateurs Selio.", 403);
  }
  /** Démonstration : réglage gardé en mémoire (rien n'est envoyé à un prestataire). */
  private demoPaymentMethods: PaymentMethodSettings = { enabled: ["card"], provider: "stripe", updatedAt: null, updatedBy: null };
  async adminGetPaymentMethods(): Promise<PaymentMethodSettings> {
    this.requireOffersOperator();
    return { ...this.demoPaymentMethods, enabled: [...this.demoPaymentMethods.enabled] };
  }
  async adminUpdatePaymentMethods(enabled: PaymentMethodKey[]): Promise<PaymentMethodSettings> {
    await this.delay(120);
    this.requireOffersOperator();
    const kept = PAYMENT_METHOD_KEYS.filter((k) => enabled.includes(k));
    if (kept.length === 0) throw new DataError("validation", "Gardez au moins un moyen de paiement.", 400);
    this.demoPaymentMethods = { ...this.demoPaymentMethods, enabled: kept, updatedAt: this.now(), updatedBy: this.s.user.id };
    return this.adminGetPaymentMethods();
  }
  async adminListOffers(): Promise<CommercialOffer[]> {
    this.requireOffersOperator();
    return [...this.offerStore.load()].sort((a, b) => Number(a.archivedAt !== null) - Number(b.archivedAt !== null) || b.createdAt.localeCompare(a.createdAt));
  }
  async adminCreateOffer(input: OfferInput): Promise<CommercialOffer> {
    await this.delay(150);
    this.requireOffersOperator();
    const list = this.offerStore.load();
    const offer = createDemoOffer(list, input, this.s.user.id, this.now());
    this.offerStore.save([offer, ...list]);
    this.audit("admin.offer_created", "commercial_offer", offer.id, { name: offer.name, code: offer.code, simulated: true });
    this.persist();
    return offer;
  }
  async adminUpdateOffer(id: string, input: OfferUpdate): Promise<CommercialOffer> {
    await this.delay(150);
    this.requireOffersOperator();
    const list = this.offerStore.load();
    const updated = updateDemoOffer(list, id, input, this.now());
    this.offerStore.save(list.map((o) => (o.id === id ? updated : o)));
    this.audit("admin.offer_updated", "commercial_offer", id, { changed: Object.keys(input), simulated: true });
    this.persist();
    return updated;
  }
  async adminDeleteOffer(id: string): Promise<OfferDeleteResult> {
    await this.delay(150);
    this.requireOffersOperator();
    const list = this.offerStore.load();
    const offer = list.find((o) => o.id === id);
    if (!offer) throw new DataError("not_found", "Offre introuvable.", 404);
    let result: OfferDeleteResult;
    if (offer.redemptions === 0) {
      this.offerStore.save(list.filter((o) => o.id !== id));
      result = { deleted: true, archived: false, offer: null };
    } else {
      const archived: CommercialOffer = { ...offer, active: false, bannerEnabled: false, archivedAt: offer.archivedAt ?? this.now(), updatedAt: this.now() };
      this.offerStore.save(list.map((o) => (o.id === id ? archived : o)));
      result = { deleted: false, archived: true, offer: archived };
    }
    this.audit(result.deleted ? "admin.offer_deleted" : "admin.offer_archived", "commercial_offer", id, { name: offer.name, simulated: true });
    this.persist();
    return result;
  }
  async completeOnboardingStep(step: string): Promise<Organization> {
    const steps = new Set(this.s.org.settings.onboarding.completedSteps);
    steps.add(step);
    return this.updateOrg({ settings: { onboarding: { completedSteps: [...steps], dismissed: this.s.org.settings.onboarding.dismissed } } });
  }

  // ---------- articles ----------
  async listItems(query: Partial<InventoryQuery>): Promise<Page<InventoryItem>> {
    const rules = this.margin();
    let list = [...this.s.items];
    if (query.status) list = list.filter((i) => i.status === query.status);
    else list = list.filter((i) => i.status !== "archived");
    if (query.category) list = list.filter((i) => i.category === query.category);
    if (query.brand) list = list.filter((i) => norm(i.brand) === norm(query.brand));
    if (query.minDaysOnline !== undefined) list = list.filter((i) => (i.status === "listed" || i.status === "reserved") && (daysOnline(i, this.clock()) ?? -1) >= query.minDaysOnline!);
    if (query.connectionId) list = list.filter((i) => i.connectionId === query.connectionId);
    if (query.photos === "none") list = list.filter((i) => i.photos.length === 0);
    if (query.origin === "purchase") list = list.filter((i) => i.tags.includes("radar"));
    // Marge projetée au prix affiché (hors port), comme le serveur ; ignorée sans « finances.read ».
    if (query.margin && can(this.session().role, "finances.read")) {
      const m = (i: InventoryItem) => (i.listedPriceCents ?? 0) - i.purchasePriceCents - i.purchaseFeesCents;
      if (query.margin === "negative") list = list.filter((i) => i.listedPriceCents !== null && m(i) < 0);
      if (query.margin === "positive") list = list.filter((i) => i.listedPriceCents !== null && m(i) > 0);
      if (query.margin === "low") list = list.filter((i) => (i.listedPriceCents ?? 0) > 0 && m(i) >= 0 && m(i) < i.listedPriceCents! * 0.3);
      if (query.margin === "good") list = list.filter((i) => (i.listedPriceCents ?? 0) > 0 && m(i) >= i.listedPriceCents! * 0.3);
    }
    if (query.q) {
      const q = norm(query.q);
      list = list.filter((i) => norm(i.title).includes(q) || norm(i.brand).includes(q) || norm(i.sku).includes(q) || i.tags.some((t) => norm(t).includes(q)));
    }
    const projected = (i: InventoryItem) => (i.listedPriceCents === null ? -Infinity : i.listedPriceCents - i.purchasePriceCents - i.purchaseFeesCents - rules.defaultShippingCostCents);
    switch (query.sort ?? "updated_desc") {
      case "created_desc": list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)); break;
      case "title_asc": list.sort((a, b) => a.title.localeCompare(b.title, "fr")); break;
      case "price_asc": list.sort((a, b) => (a.listedPriceCents ?? 0) - (b.listedPriceCents ?? 0)); break;
      case "price_desc": list.sort((a, b) => (b.listedPriceCents ?? 0) - (a.listedPriceCents ?? 0)); break;
      case "margin_desc": list.sort((a, b) => projected(b) - projected(a)); break;
      case "online_desc": list.sort((a, b) => (daysOnline(b, this.clock()) ?? -1) - (daysOnline(a, this.clock()) ?? -1)); break;
      default: list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    return paginate(list, query.page, query.pageSize);
  }
  async listSoldFacets(): Promise<{ brands: string[]; categories: string[]; fromSales: boolean }> {
    // Marques et catégories déjà vendues OU présentes dans le dressing (non archivées), comme le serveur.
    const sold = this.s.items.filter((i) => i.status === "sold");
    const pool = this.s.items.filter((i) => i.status !== "archived");
    const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => Boolean(x)))].sort((a, b) => a.localeCompare(b, "fr"));
    return { brands: uniq(pool.map((i) => i.brand)), categories: uniq(pool.map((i) => i.category)), fromSales: sold.length > 0 };
  }
  async listItemBrands(): Promise<string[]> {
    return [...new Set(this.s.items.map((i) => i.brand).filter((b): b is string => Boolean(b)))].sort((a, b) => a.localeCompare(b, "fr"));
  }
  async getItem(id: string): Promise<InventoryItem> {
    return this.itemById(id);
  }
  /** Démonstration : rien n'est publié sur Vinted ; les articles prêts sont comptés comme « en file ». */
  async publishToVinted(itemIds: string[]): Promise<{ queued: number; refused: { itemId: string; reason: string }[] }> {
    return { queued: itemIds.length, refused: [] };
  }

  async createItem(input: InventoryItemCreate): Promise<InventoryItem> {
    const st = this.s;
    const parsed = inventoryItemCreateSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", "Article invalide", 400, parsed.error.flatten());
    const active = st.items.filter((i) => i.status !== "archived").length;
    if (active >= st.subscription.quotas.items) throw new DataError("quota_exceeded", `Quota d'articles atteint (${st.subscription.quotas.items}).`, 402);
    const now = this.now();
    const item: InventoryItem = { ...parsed.data, id: newId(), orgId: st.org.id, sku: parsed.data.sku || nextSku(parsed.data.category, st.items.map((i) => i.sku)), listedAt: parsed.data.status === "listed" ? now : null, soldAt: null, archivedAt: null, createdAt: now, updatedAt: now };
    st.items.unshift(item);
    this.logEvent(item.id, "created", {}, "Création");
    this.audit("item.created", "inventory_item", item.id, {});
    this.persist();
    return item;
  }
  /** Brouillon du générateur : même règle que le serveur (« studio.generate », en stock, sans prix d'achat ni publication). */
  async createStudioDraft(input: StudioDraftInput): Promise<InventoryItem> {
    if (!can(this.session().role, "studio.generate")) throw new DataError("forbidden", "Action non autorisée pour ce rôle.", 403);
    const title = input.title;
    return this.createItem({
      title: input.title, description: input.description ?? "", brand: input.brand ?? null, size: input.size ?? null,
      ...(input.category ? { category: input.category } : {}), ...(input.condition ? { condition: input.condition } : {}),
      listedPriceCents: input.listedPriceCents ?? null,
      photos: (input.photos ?? []).map((p, position) => ({ id: p.id ?? newId(), url: p.url, alt: p.alt || title, position })),
      purchasePriceCents: 0, purchaseFeesCents: 0, floorPriceCents: null, status: "in_stock", connectionId: null,
      tags: ["générateur", "brouillon"], attributes: (input.attributes ?? {}) as InventoryItemCreate["attributes"],
    } as InventoryItemCreate);
  }
  async updateItem(id: string, input: InventoryItemUpdate): Promise<InventoryItem> {
    const parsed = inventoryItemUpdateSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", "Modification invalide", 400, parsed.error.flatten());
    const { expectedUpdatedAt, ...fields } = parsed.data;
    const before = this.itemById(id);
    // Même règle que le serveur : modifié entre-temps (autre onglet) → refus clair, jamais d'écrasement silencieux.
    if (expectedUpdatedAt && new Date(expectedUpdatedAt).getTime() !== new Date(before.updatedAt).getTime()) {
      throw new DataError("item_conflict", "Cet article a été modifié entre-temps (dans un autre onglet ou par un membre de l'équipe). Rechargez la page pour voir sa version actuelle, puis refaites vos changements.", 409);
    }
    const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Partial<InventoryItem>;
    if (patch.status && patch.status !== before.status && !canChangeItemStatus(before.status, patch.status)) throw new DataError("validation", `Transition de statut interdite : ${before.status} → ${patch.status}`, 400);
    const after: InventoryItem = { ...before, ...patch, updatedAt: this.now() };
    if (patch.status === "listed" && !before.listedAt) after.listedAt = after.updatedAt;
    if (patch.status === "archived") after.archivedAt = after.updatedAt;
    if (patch.status && patch.status !== "archived") after.archivedAt = null;
    if (patch.status === "sold" && !before.soldAt) after.soldAt = after.updatedAt;
    const changes = diffItem(before, after);
    const idx = this.s.items.findIndex((i) => i.id === id);
    this.s.items[idx] = after;
    // Vendu : les autres annonces de l'article passent « à retirer » (synchronisation du stock, D67).
    if (after.status === "sold" && before.status !== "sold") {
      const ev = demoSyncAfterSale(this.s as DemoChannelsHolder, after, this.pendingSale ?? { source: "item_status", connectionId: after.connectionId }, this.now());
      if (ev) this.audit("stock.synced", "inventory_item", id, { eventId: ev.id, soldChannel: ev.soldChannel, removals: ev.removals });
    }
    // Stock auto : article coché « à remettre en ligne » → nouvel article identique (même règle que le serveur).
    if (after.status === "sold" && before.status !== "sold") await this.relistSold(after);
    if (Object.keys(changes).length > 0) {
      const kind: InventoryEvent["kind"] = changes.status ? "status_changed" : changes.listedPriceCents || changes.floorPriceCents ? "price_changed" : "updated";
      this.logEvent(id, kind, changes);
      this.audit("item.updated", "inventory_item", id, { fields: Object.keys(changes) });
    }
    this.persist();
    return after;
  }
  /** Remise en ligne d'un article vendu coché (Stock auto) : copie en stock, qui le remplace dans la liste cochée. */
  private async relistSold(sold: InventoryItem): Promise<void> {
    const settings = this.s.org.settings.automation.stock;
    const decision = relistDecision(settings, sold, this.s.connections, this.s.org.settings.automation.scopes.stock);
    if (!decision.relist) return;
    try {
      const copy = await this.createItem({
        title: sold.title, description: sold.description, brand: sold.brand, size: sold.size, category: sold.category, condition: sold.condition,
        photos: sold.photos, purchasePriceCents: sold.purchasePriceCents, purchaseFeesCents: sold.purchaseFeesCents,
        listedPriceCents: sold.listedPriceCents, floorPriceCents: sold.floorPriceCents, purchasedAt: sold.purchasedAt,
        connectionId: decision.connectionId, attributes: sold.attributes, status: "in_stock",
        tags: [...new Set([...sold.tags.filter((t) => t !== "remise-en-ligne"), "remise-en-ligne"])],
      } as InventoryItemCreate);
      const automation = this.s.org.settings.automation;
      this.s.org = { ...this.s.org, settings: { ...this.s.org.settings, automation: { ...automation, stock: { ...settings, itemIds: replaceRelisted(settings.itemIds, sold.id, copy.id) } } } };
      this.audit("stock.relisted", "inventory_item", copy.id, { soldItemId: sold.id, connectionId: decision.connectionId });
    } catch (e) {
      if (!(e instanceof DataError && e.code === "quota_exceeded")) throw e;
    }
  }
  async setItemStatus(id: string, status: InventoryItem["status"]): Promise<InventoryItem> {
    const it = this.itemById(id);
    if (!canChangeItemStatus(it.status, status)) throw new ItemTransitionError(it.status, status);
    return this.updateItem(id, { status, ...(status === "sold" ? {} : {}) });
  }
  async deleteItem(id: string): Promise<void> {
    const it = this.itemById(id);
    if (this.s.orders.some((o) => o.itemId === id)) throw new DataError("conflict", "Cet article est lié à une commande : archivez-le plutôt.", 409);
    this.s.items = this.s.items.filter((i) => i.id !== id);
    this.s.itemEvents = this.s.itemEvents.filter((e) => e.itemId !== id);
    this.audit("item.deleted", "inventory_item", id, { title: it.title });
    this.persist();
  }
  /** Photos ajoutées seules (« items.photos.write ») : le contributeur photos ne touche à rien d'autre. */
  async addItemPhotos(id: string, photos: Photo[]): Promise<InventoryItem> {
    if (!can(this.session().role, "items.photos.write")) throw new DataError("forbidden", "Votre rôle ne permet pas d'ajouter des photos.", 403);
    const before = this.itemById(id);
    if (photos.length === 0) return before;
    if (before.photos.length + photos.length > 12) throw new DataError("validation", "12 photos au plus par article.", 400);
    const added = photos.map((p, i) => ({ ...p, position: before.photos.length + i }));
    const after: InventoryItem = { ...before, photos: [...before.photos, ...added], updatedAt: this.now() };
    this.s.items[this.s.items.findIndex((i) => i.id === id)] = after;
    this.logEvent(id, "updated", { photos: { from: before.photos.length, to: after.photos.length } }, "Photos ajoutées");
    this.audit("item.photos_added", "inventory_item", id, { count: added.length });
    this.persist();
    return after;
  }
  async bulkItems(action: BulkItemAction): Promise<{ affected: number }> {
    if (action.action === "set_price" && action.listedPriceCents === undefined) throw new DataError("validation", "Indiquez le nouveau prix.", 400);
    if (action.action === "adjust_price" && action.priceRate === undefined) throw new DataError("validation", "Indiquez le pourcentage d'ajustement.", 400);
    let affected = 0;
    for (const id of action.ids) {
      const it = this.s.items.find((i) => i.id === id);
      if (!it) continue;
      try {
        switch (action.action) {
          case "archive": if (it.status !== "archived") { await this.updateItem(id, { status: "archived" }); affected++; } break;
          case "restore": if (it.status === "archived") { await this.updateItem(id, { status: "in_stock" }); affected++; } break;
          case "set_status": if (action.status && action.status !== it.status) { await this.updateItem(id, { status: action.status }); affected++; } break;
          case "set_floor_margin": if (action.floorMarginCents !== undefined) { await this.updateItem(id, { floorPriceCents: it.purchasePriceCents + it.purchaseFeesCents + action.floorMarginCents }); affected++; } break;
          case "add_tag": if (action.tag && !it.tags.includes(action.tag)) { await this.updateItem(id, { tags: [...it.tags, action.tag] }); affected++; } break;
          case "delete": await this.deleteItem(id); affected++; break;
          case "set_price": if (action.listedPriceCents !== undefined && action.listedPriceCents !== it.listedPriceCents) { await this.updateItem(id, { listedPriceCents: action.listedPriceCents }); affected++; } break;
          case "adjust_price": {
            const next = action.priceRate !== undefined ? adjustedPrice(it.listedPriceCents, it.floorPriceCents, action.priceRate) : null;
            if (next !== null && next !== it.listedPriceCents) { await this.updateItem(id, { listedPriceCents: next }); affected++; }
            break;
          }
          case "republish": {
            if (it.status !== "listed" && it.status !== "reserved") break;
            const variant = republicationPlan(it, { now: this.clock(), republishAfterDays: this.s.org.settings.dressing.republishAfterDays }).next;
            if (!variant) break;
            await this.republishItem(id, variant.id);
            affected++;
            break;
          }
        }
      } catch {
        // une ligne en échec n'interrompt pas le lot ; elle n'est pas comptée
      }
    }
    this.audit("item.bulk", "inventory_item", null, { action: action.action, affected });
    this.persist();
    return { affected };
  }
  async importItems(items: InventoryItemCreate[]): Promise<{ created: number }> {
    let created = 0;
    for (const input of items) {
      const it = await this.createItem(input);
      this.logEvent(it.id, "imported", {}, "Import CSV");
      created++;
    }
    this.audit("item.imported", "inventory_item", null, { created });
    this.persist();
    return { created };
  }
  async exportItemsCsv(): Promise<string> {
    this.usage("export.csv", { kind: "items" });
    this.persist();
    return toCsv([EXPORT_HEADERS, ...this.s.items.map((i) => inventoryToCsvRow(i))]);
  }
  async itemHistory(id: string): Promise<InventoryEvent[]> {
    return this.s.itemEvents.filter((e) => e.itemId === id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  /** Compteurs de « Articles et stock » : même calcul que le serveur (`repos.items.summary`). */
  async itemSummary(): Promise<ItemSummary> {
    const now = this.clock();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
    const republishAfterDays = this.s.org.settings.dressing.republishAfterDays;
    const items = this.s.items;
    const stock = items.filter((i) => i.status === "in_stock" || i.status === "listed" || i.status === "reserved");
    const online = items.filter((i) => i.status === "listed" || i.status === "reserved");
    return {
      active: items.filter((i) => i.status !== "archived").length,
      inStock: items.filter((i) => i.status === "in_stock").length,
      listed: items.filter((i) => i.status === "listed").length,
      reserved: items.filter((i) => i.status === "reserved").length,
      soldThisMonth: items.filter((i) => i.status === "sold" && (i.soldAt ?? "") >= monthStart).length,
      stockValueCents: can(this.session().role, "finances.read") ? stock.reduce((s, i) => s + i.purchasePriceCents + i.purchaseFeesCents, 0) : null,
      listedValueCents: online.reduce((s, i) => s + (i.listedPriceCents ?? 0), 0),
      withoutPhoto: stock.filter((i) => i.photos.length === 0).length,
      toRepublish: online.filter((i) => (daysOnline(i, now) ?? -1) >= republishAfterDays).length,
      republishAfterDays,
    };
  }

  // ---------- Selio Manager : journal d'activité et raccourcis ----------
  async listActivity(query: ActivityQuery): Promise<ActivityPage> {
    const st = this.s;
    const names = new Map(st.users.map((u) => [u.id, u.displayName]));
    return demoActivityPage(demoActivityRows(st, (st as DemoStudioHolder).studio?.preps ?? []), query, { role: this.session().role, memberName: (id) => names.get(id) ?? null, viewerUserId: this.session().user.id });
  }
  /**
   * Équivalent démo de `recordActivity` (@selio/core) : une action sans trace propre (Selio Bot…) rangée dans le
   * journal d'audit sous « activity.<verbe> », lue ensuite par le journal d'activité.
   */
  recordDemoActivity(input: ActivityRecordInput): void {
    const parsed = activityRecordInputSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", "Action du journal invalide", 400);
    const a = parsed.data;
    this.s.audit.unshift({ id: newId(), orgId: this.s.org.id, actorUserId: a.actorUserId, action: `activity.${a.verb}`, targetType: a.targetType, targetId: a.targetId, meta: { actor: a.actor, status: a.status, ...(a.summary ? { summary: sanitizeUntrustedText(a.summary, 200) } : {}), targetType: a.targetType, targetId: a.targetId, itemId: a.itemId, itemTitle: a.itemTitle, counterpart: a.counterpart, priceCents: a.priceCents, purchaseCents: a.purchaseCents }, ip: null, createdAt: this.now() });
    if (this.s.audit.length > 500) this.s.audit.length = 500;
    this.persist();
  }
  async getPreferences(): Promise<UserPreferences> {
    const saved = (this.s as DemoPreferencesHolder).preferences?.[this.s.user.id];
    const parsed = userPreferencesSchema.safeParse(saved ?? {});
    return parsed.success ? parsed.data : userPreferencesSchema.parse({});
  }
  async updatePreferences(patch: UserPreferencesUpdate): Promise<UserPreferences> {
    const parsed = userPreferencesUpdateSchema.safeParse(patch ?? {});
    if (!parsed.success) throw new DataError("validation", parsed.error.issues[0]?.message ?? "Préférences invalides", 400);
    const holder = this.s as DemoPreferencesHolder;
    const current = await this.getPreferences();
    const next = { ...current, ...Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined)) } as UserPreferences;
    holder.preferences = { ...(holder.preferences ?? {}), [this.s.user.id]: next };
    this.persist();
    return next;
  }

  // ---------- clients ----------
  private customerStats(id: string) {
    const orders = this.s.orders.filter((o) => o.customerId === id && o.status !== "cancelled" && o.status !== "refunded");
    return { orderCount: orders.length, revenueCents: orders.reduce((s, o) => s + o.salePriceCents, 0), marginCents: orders.reduce((s, o) => s + orderMargin(o).marginCents, 0) };
  }
  async listCustomers(query: Partial<CustomerQuery>) {
    let list = this.s.customers.map((c) => ({ ...c, ...this.customerStats(c.id) }));
    if (query.q) {
      const q = norm(query.q);
      list = list.filter((c) => norm(c.displayName).includes(q) || norm(c.handle).includes(q) || norm(c.city).includes(q));
    }
    if (query.tag) list = list.filter((c) => c.tags.includes(query.tag!));
    switch (query.sort ?? "last_contact_desc") {
      case "name_asc": list.sort((a, b) => a.displayName.localeCompare(b.displayName, "fr")); break;
      case "orders_desc": list.sort((a, b) => b.orderCount - a.orderCount); break;
      case "revenue_desc": list.sort((a, b) => b.revenueCents - a.revenueCents || b.orderCount - a.orderCount); break;
      default: list.sort((a, b) => (b.lastContactAt ?? "").localeCompare(a.lastContactAt ?? ""));
    }
    return paginate(list, query.page, query.pageSize);
  }
  async getCustomerTimeline(id: string): Promise<CustomerTimeline> {
    const customer = this.customerById(id);
    const conversations = this.s.conversations.filter((c) => c.customerId === id).sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""));
    const orders = this.s.orders.filter((o) => o.customerId === id).map((o) => ({ ...o, item: this.s.items.find((i) => i.id === o.itemId) ?? null }));
    const events: CustomerTimeline["events"] = [{ at: customer.createdAt, kind: "created", label: "Fiche créée" }];
    for (const c of conversations) for (const m of this.s.messages.filter((m) => m.conversationId === c.id)) events.push({ at: m.createdAt, kind: "message", label: `${m.direction === "inbound" ? "Message reçu" : "Message envoyé"} : ${m.body.slice(0, 80)}`, to: `/app/messages/${c.id}` });
    for (const o of orders) events.push({ at: o.createdAt, kind: "order", label: `Commande ${o.item?.title ?? ""} — ${o.status}`, to: `/app/orders/${o.id}` });
    events.sort((a, b) => b.at.localeCompare(a.at));
    const stats = this.customerStats(id);
    return { customer, conversations, orders, events, totals: { orders: stats.orderCount, revenueCents: stats.revenueCents, marginCents: stats.marginCents } };
  }
  async createCustomer(input: CustomerCreate): Promise<Customer> {
    const parsed = customerCreateSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", "Client invalide", 400, parsed.error.flatten());
    const dup = this.s.customers.find((c) => parsed.data.handle && norm(c.handle) === norm(parsed.data.handle) && c.provider === parsed.data.provider);
    if (dup) throw new DataError("conflict", `Un client avec le pseudo « ${parsed.data.handle} » existe déjà.`, 409, { existingId: dup.id });
    const now = this.now();
    const c: Customer = { ...parsed.data, id: newId(), orgId: this.s.org.id, createdAt: now, updatedAt: now };
    this.s.customers.unshift(c);
    this.audit("customer.created", "customer", c.id, {});
    this.persist();
    return c;
  }
  async updateCustomer(id: string, input: CustomerUpdate): Promise<Customer> {
    const c = this.customerById(id);
    const patch = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as Partial<Customer>;
    const after = { ...c, ...patch, updatedAt: this.now() };
    this.s.customers[this.s.customers.findIndex((x) => x.id === id)] = after;
    this.audit("customer.updated", "customer", id, { fields: Object.keys(patch) });
    this.persist();
    return after;
  }
  async mergeCustomers(keepId: string, mergeId: string): Promise<Customer> {
    const keep = this.customerById(keepId);
    const merge = this.customerById(mergeId);
    for (const c of this.s.conversations) if (c.customerId === mergeId) c.customerId = keepId;
    for (const o of this.s.orders) if (o.customerId === mergeId) o.customerId = keepId;
    keep.tags = [...new Set([...keep.tags, ...merge.tags])];
    keep.notes = [keep.notes, merge.notes].filter(Boolean).join("\n");
    keep.lastContactAt = [keep.lastContactAt, merge.lastContactAt].filter(Boolean).sort().pop() ?? null;
    this.s.customers = this.s.customers.filter((c) => c.id !== mergeId);
    this.audit("customer.merged", "customer", keepId, { mergedId: mergeId });
    this.persist();
    return keep;
  }

  // ---------- messagerie ----------
  async listConversations(query: Partial<ConversationQuery>) {
    let list = this.s.conversations.map((c) => ({ ...c, customer: this.customerById(c.customerId), item: c.itemId ? this.s.items.find((i) => i.id === c.itemId) ?? null : null }));
    list = list.filter((c) => c.status === (query.status ?? "open"));
    if (query.unread) list = list.filter((c) => c.unreadCount > 0);
    if (query.itemId) list = list.filter((c) => c.itemId === query.itemId);
    if (query.customerId) list = list.filter((c) => c.customerId === query.customerId);
    if (query.q) {
      const q = norm(query.q);
      list = list.filter((c) => norm(c.customer.displayName).includes(q) || norm(c.item?.title).includes(q) || norm(c.lastMessagePreview).includes(q));
    }
    list.sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""));
    return paginate(list, query.page, query.pageSize ?? 50);
  }
  async getConversation(id: string): Promise<ConversationDetail> {
    const conversation = this.convById(id);
    const messages = this.s.messages.filter((m) => m.conversationId === id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { conversation, messages, customer: this.customerById(conversation.customerId), item: conversation.itemId ? this.s.items.find((i) => i.id === conversation.itemId) ?? null : null, connection: this.s.connections.find((c) => c.id === conversation.connectionId) ?? null, lastOffer: this.lastOffer(conversation) };
  }
  async markConversationRead(id: string): Promise<void> {
    const c = this.convById(id);
    if (c.unreadCount === 0) return;
    c.unreadCount = 0;
    const now = this.now();
    for (const m of this.s.messages) if (m.conversationId === id && m.direction === "inbound" && !m.readAt) m.readAt = now;
    this.persist();
  }
  async setConversationBot(id: string, paused: boolean): Promise<Conversation> {
    const c = this.convById(id);
    c.botPaused = paused;
    c.updatedAt = this.now();
    this.persist();
    return { ...c };
  }
  async setConversationStatus(id: string, status: Conversation["status"]): Promise<void> {
    const c = this.convById(id);
    c.status = status;
    c.updatedAt = this.now();
    this.persist();
  }
  async createDraft(input: { conversationId: string; body: string; offerCents?: number | null }): Promise<Message> {
    const conv = this.convById(input.conversationId);
    const body = sanitizeUntrustedText(input.body, 4000);
    if (!body) throw new DataError("validation", "Le message est vide.", 400);
    const m: Message = { id: newId(), orgId: this.s.org.id, conversationId: conv.id, direction: "outbound", source: "user", status: "draft", body, offerCents: input.offerCents ?? null, aiRequestId: null, ruleId: null, externalRef: null, error: null, simulated: false, createdAt: this.now(), sentAt: null, readAt: null };
    this.s.messages.push(m);
    this.persist();
    return m;
  }
  async updateDraft(messageId: string, body: string): Promise<Message> {
    const m = this.s.messages.find((x) => x.id === messageId);
    if (!m) throw new DataError("not_found", "Brouillon introuvable", 404);
    if (m.status !== "draft" && m.status !== "failed") throw new DataError("conflict", "Seul un brouillon (ou un envoi en échec) peut être modifié.", 409);
    m.body = sanitizeUntrustedText(body, 4000);
    m.status = "draft";
    m.error = null;
    this.persist();
    return m;
  }
  async deleteDraft(messageId: string): Promise<void> {
    const m = this.s.messages.find((x) => x.id === messageId);
    if (!m) return;
    if (m.status !== "draft" && m.status !== "failed") throw new DataError("conflict", "Seul un brouillon peut être supprimé.", 409);
    // Comme le serveur : brouillon de relance supprimé → sa tâche est annulée (et compte comme relance faite).
    for (const j of this.s.jobs) {
      if ((j.status === "awaiting_approval" || j.status === "queued") && j.payload.draftMessageId === messageId) { j.status = "cancelled"; j.finishedAt = this.now(); j.updatedAt = j.finishedAt; }
    }
    this.s.messages = this.s.messages.filter((x) => x.id !== messageId);
    this.persist();
  }
  async sendMessage(messageId: string): Promise<Message> {
    const m = this.s.messages.find((x) => x.id === messageId);
    if (!m) throw new DataError("not_found", "Message introuvable", 404);
    if (m.status === "sent" || m.status === "pending") throw new DataError("conflict", "Ce message est déjà envoyé ou en cours d'envoi.", 409);
    const conv = this.convById(m.conversationId);
    const connection = this.s.connections.find((c) => c.id === conv.connectionId);
    const connector = getConnector(connection?.provider ?? "demo");
    const sendCap = connection?.capabilities.find((c) => c.capability === "send_message");
    if (!connection || !connector.sendMessage || !sendCap || sendCap.state === "unavailable" || connection.status === "disconnected" || connection.status === "expired") {
      m.status = "failed";
      m.error = !connection ? "Aucune connexion associée à cette conversation." : sendCap?.state === "unavailable" ? "Ce connecteur ne permet pas l'envoi automatique : utilisez l'extension pour valider le message dans Vinted." : `Connexion « ${connection.label} » ${connection.status === "expired" ? "expirée" : "déconnectée"}.`;
      this.persist();
      return m;
    }
    m.status = "pending";
    this.persist();
    await this.delay(400);
    const result = await connector.sendMessage({ orgId: this.s.org.id, connectionId: connection.id, config: connection.config, now: this.clock() }, { conversationRef: conv.externalRef ?? conv.id, body: m.body, idempotencyKey: m.id });
    if (result.ok) {
      m.status = "sent";
      m.sentAt = result.data.sentAt;
      m.externalRef = result.data.externalRef;
      m.simulated = result.simulated;
      m.error = null;
      conv.lastMessageAt = m.sentAt;
      conv.lastMessagePreview = m.body.slice(0, 120);
      conv.updatedAt = m.sentAt;
      if (m.offerCents !== null && m.source !== "buyer") conv.negotiationRounds += 1;
      const customer = this.customerById(conv.customerId);
      customer.lastContactAt = m.sentAt;
      // Brouillon de relance envoyé depuis la messagerie : la tâche qui l'attendait est close.
      for (const j of this.s.jobs) {
        if ((j.status === "awaiting_approval" || j.status === "queued") && j.payload.draftMessageId === m.id) { j.status = "succeeded"; j.result = { messageId: m.id, sentFromMessages: true }; j.finishedAt = this.now(); j.updatedAt = j.finishedAt; }
      }
    } else {
      m.status = "failed";
      m.error = result.message;
    }
    this.audit("message.sent", "message", m.id, { status: m.status, simulated: m.simulated });
    this.persist();
    return m;
  }
  /** Remise maximale décidée par l'IA pour cet article (simulateur), ou 0 % si la remise IA est désactivée (D88). */
  private negotiationRules(item: InventoryItem) {
    const margin = this.margin();
    if (!this.s.org.settings.automation.negotiation.aiDiscount) return { ...margin, maxDiscountRate: 0 };
    return { ...margin, maxDiscountRate: demoPriceAdvice(item, this.clock(), null).negotiationMaxPercent / 100 };
  }

  async evaluateOffer(conversationId: string, offerCents: number): Promise<NegotiationResult> {
    const conv = this.convById(conversationId);
    if (!conv.itemId) throw new DataError("validation", "Cette conversation n'est liée à aucun article.", 400);
    const item = this.itemById(conv.itemId);
    return evaluateOffer({ item, offerCents, rules: this.negotiationRules(item), roundsSoFar: conv.negotiationRounds, now: this.clock() });
  }
  async suggestReply(conversationId: string): Promise<SuggestionResult> {
    const st = this.s;
    const detail = await this.getConversation(conversationId);
    if (!st.org.settings.ai.enabled) throw new DataError("ai_unavailable", "L'assistant IA est désactivé dans les paramètres.", 409);
    const { used, quota } = this.aiMonth();
    if (used >= quota) throw new DataError("quota_exceeded", AI_BUSY_MESSAGE, 402);
    const item = detail.item;
    const evaluation = detail.lastOffer?.evaluation ?? null;
    const inbound = detail.messages.filter((m) => m.direction === "inbound");
    const suspicious = inbound.some((m) => scanForInjection(m.body).suspicious);
    const started = Date.now();
    const req: AiRequest = { id: newId(), orgId: st.org.id, kind: "reply_suggestion", provider: "mock", model: "selio-mock-v1", status: "running", conversationId, itemId: item?.id ?? null, promptTokens: 0, outputTokens: 0, latencyMs: 0, validated: false, rejectionReason: null, error: null, createdAt: this.now(), finishedAt: null };
    st.aiRequests.unshift(req);
    const result = await this.ai.suggestReply(st.org.id, {
      buyerName: detail.customer.displayName.split(" ")[0] ?? null,
      itemTitle: item?.title ?? "l'article",
      listedPriceCents: item?.listedPriceCents ?? null,
      floorPriceCents: item?.floorPriceCents ?? 0,
      purchasePriceCents: item?.purchasePriceCents ?? 0,
      decision: evaluation,
      offerCents: detail.lastOffer?.offerCents ?? null,
      messages: detail.messages.map((m) => ({ direction: m.direction, body: m.body })),
      settings: { tone: st.org.settings.ai.tone, signature: st.org.settings.ai.signature },
    });
    req.status = result.validated ? "succeeded" : "rejected";
    req.promptTokens = result.usage.promptTokens;
    req.outputTokens = result.usage.outputTokens;
    req.latencyMs = Math.max(result.latencyMs, Date.now() - started);
    req.validated = result.validated;
    req.rejectionReason = result.rejectionReason;
    req.finishedAt = this.now();
    this.usage("ai.request", { requestId: req.id, suspicious });
    const draft: Message = { id: newId(), orgId: st.org.id, conversationId, direction: "outbound", source: "ai", status: "draft", body: result.suggestion.reply, offerCents: result.suggestion.proposedPriceCents, aiRequestId: req.id, ruleId: null, externalRef: null, error: null, simulated: false, createdAt: this.now(), sentAt: null, readAt: null };
    st.messages.push(draft);
    this.persist();
    return { draft, suggestion: result.suggestion, evaluation, source: result.source, provider: result.provider, model: result.model, validated: result.validated, rejectionReason: result.rejectionReason, simulated: true };
  }
  async simulateIncomingMessage(conversationId: string | null, body?: string): Promise<Conversation> {
    const st = this.s;
    const now = this.now();
    let conv: Conversation;
    if (conversationId) conv = this.convById(conversationId);
    else {
      const connector = getConnector("demo");
      const res = await connector.readConversations!({ orgId: st.org.id, connectionId: "conn-demo", config: {}, now: this.clock() });
      const ext = res.ok ? res.data[0]! : null;
      const listed = st.items.filter((i) => i.status === "listed");
      const item = listed[hashString(now) % Math.max(1, listed.length)] ?? null;
      let customer = ext ? st.customers.find((c) => c.handle === ext.buyerHandle) : undefined;
      if (!customer) {
        customer = { id: newId(), orgId: st.org.id, displayName: ext?.buyerHandle ?? "Acheteur", handle: ext?.buyerHandle ?? null, provider: "demo", externalRef: null, notes: "", tags: [], city: null, firstContactAt: now, lastContactAt: now, createdAt: now, updatedAt: now };
        st.customers.unshift(customer);
      }
      conv = { id: newId(), orgId: st.org.id, customerId: customer.id, itemId: item?.id ?? null, connectionId: "conn-demo", provider: "demo", externalRef: ext?.externalRef ?? null, status: "open", unreadCount: 0, negotiationRounds: 0, botPaused: false, lastMessageAt: null, lastMessagePreview: "", createdAt: now, updatedAt: now };
      st.conversations.unshift(conv);
      body = body ?? ext?.messages[0]?.body ?? "Bonjour, est-ce toujours disponible ?";
    }
    const text = sanitizeUntrustedText(body ?? "Bonjour, est-ce toujours disponible ?", 2000);
    const m: Message = { id: newId(), orgId: st.org.id, conversationId: conv.id, direction: "inbound", source: "buyer", status: "received", body: text, offerCents: extractOfferCents(text), aiRequestId: null, ruleId: null, externalRef: `sim-${newId().slice(0, 8)}`, error: null, simulated: true, createdAt: now, sentAt: null, readAt: null };
    st.messages.push(m);
    conv.unreadCount += 1;
    conv.lastMessageAt = now;
    conv.lastMessagePreview = text.slice(0, 120);
    conv.updatedAt = now;
    conv.status = "open";
    this.customerById(conv.customerId).lastContactAt = now;
    this.persist();
    return conv;
  }

  // ---------- commandes ----------
  async listOrders(query: Partial<OrderQuery>) {
    let list = this.s.orders.map((o) => ({ ...o, item: this.s.items.find((i) => i.id === o.itemId) ?? null, customer: this.s.customers.find((c) => c.id === o.customerId) ?? null }));
    if (query.status) list = list.filter((o) => o.status === query.status);
    if (query.customerId) list = list.filter((o) => o.customerId === query.customerId);
    if (query.itemId) list = list.filter((o) => o.itemId === query.itemId);
    if (query.connectionId) list = list.filter((o) => (o.connectionId ?? o.item?.connectionId ?? null) === query.connectionId);
    if (query.q) {
      const q = norm(query.q);
      list = list.filter((o) => norm(o.item?.title).includes(q) || norm(o.customer?.displayName).includes(q) || norm(o.externalRef).includes(q));
    }
    list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return paginate(list, query.page, query.pageSize);
  }
  async getOrder(id: string) {
    const order = this.orderById(id);
    return { order, item: this.s.items.find((i) => i.id === order.itemId) ?? null, customer: this.s.customers.find((c) => c.id === order.customerId) ?? null, shipment: this.s.shipments.find((sh) => sh.orderId === id) ?? null, marginCents: orderMargin(order).marginCents };
  }
  async createOrder(input: OrderCreate): Promise<{ order: Order; created: boolean }> {
    const parsed = orderCreateSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", "Commande invalide", 400, parsed.error.flatten());
    const st = this.s;
    const item = this.itemById(parsed.data.itemId);
    this.customerById(parsed.data.customerId);
    const now = this.now();
    const provider = st.connections.find((c) => c.id === item.connectionId)?.provider ?? "demo";
    const dedupeKey = orderDedupeKey({ provider, externalRef: parsed.data.externalRef ?? null, itemId: item.id, customerId: parsed.data.customerId, day: localDayKey(this.clock(), st.org.settings.timezone) });
    const existing = st.orders.find((o) => o.dedupeKey === dedupeKey);
    if (existing) return { order: existing, created: false };
    if (item.status === "sold") throw new DataError("conflict", "Cet article est déjà vendu.", 409);
    const status = parsed.data.status ?? "pending";
    const order: Order = {
      id: newId(), orgId: st.org.id, itemId: item.id, customerId: parsed.data.customerId, conversationId: parsed.data.conversationId ?? null, connectionId: item.connectionId, provider, externalRef: parsed.data.externalRef ?? null, dedupeKey, status,
      salePriceCents: parsed.data.salePriceCents, platformFeeCents: parsed.data.platformFeeCents ?? 0, shippingCostCents: parsed.data.shippingCostCents ?? st.org.settings.margin.defaultShippingCostCents, otherCostsCents: parsed.data.otherCostsCents ?? 0,
      purchasePriceCents: item.purchasePriceCents, purchaseFeesCents: item.purchaseFeesCents,
      statusHistory: [{ status, at: now, note: null }], simulated: true, createdAt: now, updatedAt: now,
    };
    st.orders.unshift(order);
    const newStatus = itemStatusForOrder(status);
    if (canChangeItemStatus(item.status, newStatus)) await this.updateItem(item.id, { status: newStatus, ...(newStatus === "sold" ? {} : {}) });
    if (newStatus === "sold") { const it = this.itemById(item.id); it.soldAt = now; }
    this.audit("order.created", "order", order.id, { status });
    this.persist();
    return { order, created: true };
  }
  async updateOrder(id: string, input: Partial<Pick<Order, "salePriceCents" | "platformFeeCents" | "shippingCostCents" | "otherCostsCents">>): Promise<Order> {
    const o = this.orderById(id);
    Object.assign(o, Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)), { updatedAt: this.now() });
    this.audit("order.updated", "order", id, { fields: Object.keys(input) });
    this.persist();
    return o;
  }
  async transitionOrder(id: string, status: OrderStatus, note?: string): Promise<Order> {
    const o = this.orderById(id);
    let next: Order;
    try {
      next = transitionOrder(o, status, this.now(), note ?? null);
    } catch (e) {
      if (e instanceof OrderTransitionError) throw new DataError("validation", e.message, 400);
      throw e;
    }
    this.s.orders[this.s.orders.findIndex((x) => x.id === id)] = next;
    const item = this.s.items.find((i) => i.id === o.itemId);
    if (item) {
      // Retour après la vente : l'article revient en stock (comme sur le serveur).
      const target = itemStatusForOrder(status) === "listed" && item.status === "sold" ? "in_stock" : itemStatusForOrder(status);
      if (item.status !== target && canChangeItemStatus(item.status, target)) {
        await this.updateItem(item.id, { status: target });
        if (target === "sold") this.itemById(item.id).soldAt = next.updatedAt;
        if (target === "listed" || target === "in_stock") this.itemById(item.id).soldAt = null;
      }
    }
    if (status === "shipped" && !this.s.shipments.some((sh) => sh.orderId === id)) {
      this.s.shipments.push({ id: newId(), orgId: this.s.org.id, orderId: id, carrier: null, trackingNumber: null, status: "in_transit", document: null, createdAt: next.updatedAt, updatedAt: next.updatedAt });
    }
    this.audit("order.transition", "order", id, { status });
    this.persist();
    return next;
  }
  async updateShipment(orderId: string, input: Partial<Pick<Shipment, "carrier" | "trackingNumber" | "status">>): Promise<Shipment> {
    this.orderById(orderId);
    let sh = this.s.shipments.find((x) => x.orderId === orderId);
    if (!sh) {
      sh = { id: newId(), orgId: this.s.org.id, orderId, carrier: null, trackingNumber: null, status: "pending", document: null, createdAt: this.now(), updatedAt: this.now() };
      this.s.shipments.push(sh);
    }
    Object.assign(sh, Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)), { updatedAt: this.now() });
    this.persist();
    return sh;
  }
  async requestShippingDocument(orderId: string): Promise<Shipment> {
    const o = this.orderById(orderId);
    const connection = this.s.connections.find((c) => c.id === o.connectionId);
    const connector = getConnector(connection?.provider ?? "demo");
    if (!connector.shippingDocument) throw new DataError("connector_unavailable", "Ce connecteur ne fournit pas de document d'expédition.", 409);
    const res = await connector.shippingDocument({ orgId: this.s.org.id, connectionId: connection?.id ?? "", config: connection?.config ?? {}, now: this.clock() }, { orderRef: o.externalRef ?? o.id });
    if (!res.ok) throw new DataError("connector_unavailable", res.message, 409);
    const sh = await this.updateShipment(orderId, { status: "label_ready" });
    sh.document = res.data;
    this.persist();
    return sh;
  }

  // ---------- analyses ----------
  async getOverview(period: PeriodPreset): Promise<OverviewData> {
    const st = this.s;
    const now = this.clock();
    const p = periodFromPreset(period, now);
    const prev = previousPeriod(p, period);
    const sales = salesKpis(st.orders, p);
    const previousSales = salesKpis(st.orders, prev);
    const stock = stockKpis(st.items, now);
    const series = salesSeries(st.orders, p, granularityFor(period));
    const open = st.conversations.filter((c) => c.status === "open");
    const alerts: OverviewData["alerts"] = [];
    for (const c of st.connections) {
      if (c.status === "expired" || c.status === "disconnected" || c.status === "degraded") alerts.push({ id: `conn-${c.id}`, tone: c.status === "degraded" ? "warning" : "danger", title: `Connexion « ${c.label} » ${c.status === "degraded" ? "dégradée" : c.status === "expired" ? "expirée" : "déconnectée"}`, description: c.lastError ?? "Vérifiez le compte dans « Comptes Vinted ».", to: "/app/accounts" });
      if (c.status === "ready") alerts.push({ id: `conn-ready-${c.id}`, tone: "info", title: `Connexion « ${c.label} » en attente de l'extension`, description: "Associez l'extension Selio pour activer la lecture des pages.", to: "/app/accounts" });
    }
    const failedJobs = st.jobs.filter((j) => j.status === "failed");
    if (failedJobs.length > 0) alerts.push({ id: "jobs-failed", tone: "danger", title: `${failedJobs.length} tâche(s) d'automatisation en échec`, description: failedJobs[0]!.error ?? "", to: "/app/automations?tab=jobs&status=failed" });
    const awaiting = st.jobs.filter((j) => j.status === "awaiting_approval");
    if (awaiting.length > 0) alerts.push({ id: "jobs-awaiting", tone: "warning", title: `${awaiting.length} action(s) automatique(s) à valider`, description: "Ces actions attendent votre validation avant exécution.", to: "/app/automations?tab=jobs&status=awaiting_approval" });
    if (st.automation.globalPaused) alerts.push({ id: "global-pause", tone: "warning", title: "Automatisations en arrêt global", description: "Aucune règle ne s'exécute tant que l'arrêt global est actif.", to: "/app/automations" });
    const staleItems = st.items.filter((i) => (i.status === "listed" || i.status === "in_stock") && daysInStock(i, now) > 45).slice(0, 5);
    return {
      period, sales, previousSales, stock, series,
      counts: { openConversations: open.length, unreadMessages: open.reduce((s, c) => s + c.unreadCount, 0), pendingOrders: st.orders.filter((o) => o.status === "pending" || o.status === "paid").length, jobsAwaiting: awaiting.length, jobsFailed: failedJobs.length },
      alerts,
      recentOrders: [...st.orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5),
      recentConversations: [...open].sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? "")).slice(0, 5),
      staleItems,
      periodLabel: periodLabel(period, now),
      dashboard: buildDashboard(st.items, st.orders, p, now, { timezone: st.org.settings.timezone, granularity: granularityFor(period) }),
      dressing: this.dressing().summary,
    };
  }
  async getAnalytics(filters: AnalyticsFilters): Promise<AnalyticsData> {
    const st = this.s;
    const now = this.clock();
    const p = periodFromPreset(filters.period, now);
    const prev = previousPeriod(p, filters.period);
    const itemMap = new Map(st.items.map((i) => [i.id, i]));
    let orders = st.orders;
    if (filters.category) orders = orders.filter((o) => itemMap.get(o.itemId)?.category === filters.category);
    if (filters.channel) orders = orders.filter((o) => o.provider === filters.channel);
    const granularity = filters.granularity ?? granularityFor(filters.period);
    const inPeriod = orders.filter((o) => new Date(o.createdAt) >= p.from && new Date(o.createdAt) < p.to && (o.status !== "cancelled" && o.status !== "refunded"));
    return {
      period: filters.period,
      sales: salesKpis(orders, p),
      previousSales: salesKpis(orders, prev),
      stock: stockKpis(st.items, now, { period: p }),
      series: salesSeries(orders, p, granularity),
      byCategory: breakdownBy(orders, (o) => itemMap.get(o.itemId)?.category ?? "other", p),
      byChannel: breakdownBy(orders, (o) => o.provider, p),
      byBrand: breakdownBy(orders, (o) => itemMap.get(o.itemId)?.brand ?? "—", p).slice(0, 8),
      topItems: inPeriod.map((o) => ({ item: itemMap.get(o.itemId)!, order: o, marginCents: orderMargin(o).marginCents })).filter((x) => x.item).sort((a, b) => b.marginCents - a.marginCents).slice(0, 5),
    };
  }
  async getAccountingBook(year: number): Promise<AccountingBook> {
    this.requireCan("finances.read", "Votre rôle ne voit pas les finances.");
    const st = this.s;
    return buildAccountingBook({ year, timeZone: st.org.settings.timezone, orders: st.orders, items: st.items, customers: st.customers, connections: st.connections, includeSimulated: true });
  }
  async exportAccountingCsv(year: number, kind: "recettes" | "achats"): Promise<string> {
    this.requireCan("analytics.export", "Votre rôle ne permet pas d'exporter.");
    const book = await this.getAccountingBook(year);
    this.usage("export.csv", { kind: `accounting.${kind}` });
    this.persist();
    return kind === "recettes" ? receiptsCsv(book) : purchasesCsv(book);
  }
  async exportAnalyticsCsv(filters: AnalyticsFilters): Promise<string> {
    const data = await this.getAnalytics(filters);
    const itemMap = new Map(this.s.items.map((i) => [i.id, i]));
    const p = periodFromPreset(filters.period, this.clock());
    const rows: (string | number | null)[][] = [["Date", "Article", "Marque", "Catégorie", "Canal", "Statut", "Prix de vente", "Frais plateforme", "Port vendeur", "Autres coûts", "Coût d'acquisition", "Marge brute", "Taux de marge"]];
    for (const o of this.s.orders.filter((o) => new Date(o.createdAt) >= p.from && new Date(o.createdAt) < p.to)) {
      const it = itemMap.get(o.itemId);
      if (filters.category && it?.category !== filters.category) continue;
      if (filters.channel && o.provider !== filters.channel) continue;
      const m = orderMargin(o);
      rows.push([o.createdAt.slice(0, 10), it?.title ?? "", it?.brand ?? "", it?.category ?? "", o.provider, o.status, (o.salePriceCents / 100).toFixed(2), (o.platformFeeCents / 100).toFixed(2), (o.shippingCostCents / 100).toFixed(2), (o.otherCostsCents / 100).toFixed(2), (m.acquisitionCents / 100).toFixed(2), (m.marginCents / 100).toFixed(2), (m.marginRate * 100).toFixed(1)]);
    }
    rows.push([]);
    rows.push(["Total CA", (data.sales.revenueCents / 100).toFixed(2)], ["Total marge brute", (data.sales.marginCents / 100).toFixed(2)], ["Commandes", data.sales.orderCount], ["Panier moyen", (data.sales.averageBasketCents / 100).toFixed(2)]);
    this.usage("export.csv", { kind: "analytics" });
    this.persist();
    return toCsv(rows);
  }

  // ---------- automatisations ----------
  async listRules(): Promise<AutomationRule[]> {
    return [...this.s.rules];
  }
  async createRule(input: AutomationRuleCreate): Promise<AutomationRule> {
    if (input.kind && CLOSED_RULE_KINDS.includes(input.kind)) throw new DataError("rule_closed", CLOSED_RULE_MESSAGE, 409);
    const parsed = automationRuleCreateSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", "Règle invalide", 400, parsed.error.flatten());
    const now = this.now();
    const rule: AutomationRule = { ...parsed.data, id: newId(), orgId: this.s.org.id, lastRunAt: null, createdAt: now, updatedAt: now };
    this.s.rules.push(rule);
    this.audit("rule.created", "automation_rule", rule.id, { kind: rule.kind });
    this.persist();
    return rule;
  }
  async updateRule(id: string, input: Partial<AutomationRuleCreate>): Promise<AutomationRule> {
    const r = this.s.rules.find((x) => x.id === id);
    if (!r) throw new DataError("not_found", "Règle introuvable", 404);
    const merged = automationRuleCreateSchema.parse({ ...r, ...input, schedule: { ...r.schedule, ...(input.schedule ?? {}) }, limits: { ...r.limits, ...(input.limits ?? {}) }, config: { ...r.config, ...(input.config ?? {}) } });
    Object.assign(r, merged, { updatedAt: this.now() });
    this.audit("rule.updated", "automation_rule", id, { enabled: r.enabled });
    this.persist();
    return r;
  }
  async deleteRule(id: string): Promise<void> {
    this.s.rules = this.s.rules.filter((r) => r.id !== id);
    this.audit("rule.deleted", "automation_rule", id, {});
    this.persist();
  }
  async getAutomationState(): Promise<AutomationState> {
    const today = localDayKey(this.clock(), this.s.org.settings.timezone);
    return { globalPaused: this.s.automation.globalPaused, pausedAt: this.s.automation.pausedAt, actionsToday: this.s.jobs.filter((j) => j.status === "succeeded" && localDayKey(new Date(j.finishedAt ?? j.createdAt), this.s.org.settings.timezone) === today).length };
  }
  async setGlobalPause(paused: boolean): Promise<AutomationState> {
    this.s.automation = { globalPaused: paused, pausedAt: paused ? this.now() : null };
    this.audit(paused ? "automation.global_pause" : "automation.global_resume", null, null, {});
    this.persist();
    return this.getAutomationState();
  }
  // ---------- Selio Bot ----------
  /** Synthèse des bots (mêmes règles que le serveur : `describeBots`) ; démonstration : rien n'est envoyé ni acheté. */
  /** Démonstration : chiffres fictifs d'un vendeur actif (30 jours), pour voir l'analyse des réponses. */
  async responseStats(): Promise<ResponseStats[]> {
    return [
      { kind: "favorites", days: 30, sent: 146, replied: 31, converted: 9 },
      {
        kind: "negotiation", days: 30, sent: 88, replied: 52, converted: 6,
        outcomes: {
          conversations: 41, accepted: 9, countered: 63, handedToSeller: 7, sold: 6,
          missed: { no_reply: 19, replied_no_sale: 11, handed_to_seller: 5 },
          topHandoffReasons: [{ reason: "Offre sous le prix plancher", count: 4 }, { reason: "Analyse de prix de l'IA indisponible pour cet article", count: 2 }, { reason: "Situation transmise : article abîmé", count: 1 }],
          medianHoursToSale: 9.5,
        },
      },
    ];
  }

  async botSummary(): Promise<BotSummary> {
    this.requireCan("automations.read", "Votre rôle ne voit pas les automatisations.");
    const st = this.s;
    const state = await this.getAutomationState();
    const auto = await this.autoBuyStatus();
    const availability = this.cloudAvailabilityNow();
    const accounts = this.cloud().accounts;
    const activeAccounts = accounts.filter((a) => a.status === "active" && a.hasSession).length;
    const consent = (await this.cloudConsentView()).current;
    const cloud: BotSummary["cloud"] = {
      available: availability.available, serverEnabled: null, reason: availability.reason, activeAccounts, accounts: accounts.length, consent,
      ready: availability.available && consent && activeAccounts > 0, activeHours: { startHour: CLOUD_ACTIVE_HOURS_DEFAULT.startHour, endHour: CLOUD_ACTIVE_HOURS_DEFAULT.endHour },
    };
    const recent: Partial<Record<BotId, BotAction[]>> = {};
    const kindOf = new Map(st.rules.map((r) => [r.id, r.kind]));
    for (const j of [...st.jobs].sort((a, b) => (b.finishedAt ?? b.createdAt).localeCompare(a.finishedAt ?? a.createdAt))) {
      const kind = j.ruleId ? kindOf.get(j.ruleId) : undefined;
      const id = kind ? botForRuleKind(kind) : null;
      if (!kind || !id) continue;
      const list = (recent[id] ??= []);
      if (list.length < 5) list.push({ at: j.finishedAt ?? j.createdAt, label: `${typeof j.payload.ruleName === "string" ? j.payload.ruleName : RULE_KIND_LABELS[kind]}${j.runsIn === "cloud" ? " · Selio Cloud" : ""} (démonstration)`, status: botActionStatus(j.status), source: j.runsIn === "cloud" ? "cloud" : "job" });
    }
    recent.auto_buy = (await this.listPurchaseRequests()).filter((p) => p.mode === "auto").slice(0, 5).map((p) => ({
      at: p.executedAt ?? p.createdAt, label: `${p.opportunity?.title ?? "Affaire"} · ${PURCHASE_STATUS_LABELS[p.status]}`, source: "purchase" as const,
      status: p.status === "executed" || p.status === "simulated" ? "done" as const : p.status === "blocked" ? "failed" as const : p.status === "cancelled" ? "skipped" as const : "pending" as const,
    }));
    const lock = (key: string) => auto.locks.find((l) => l.key === key)?.ok === true;
    const autoBuy: BotSummary["autoBuy"] = {
      serverEnabled: lock("server") && lock("shared_address"), realPurchase: auto.realPurchase, orgEnabled: auto.orgEnabled, active: auto.active,
      threshold: auto.settings.threshold, dailyCapCents: auto.settings.dailyCapCents, maxItemCents: auto.settings.maxItemCents, reasons: auto.reasons, notice: auto.notice,
    };
    return {
      stopped: state.globalPaused, stoppedAt: state.pausedAt, canManage: can(this.session().role, "automations.write"),
      plan: st.subscription.plan, actionsToday: state.actionsToday, actionsPerDay: st.subscription.quotas.automationActionsPerDay,
      cloud, autoBuy,
      bots: describeBots({ rules: st.rules, plan: st.subscription.plan, quotas: st.subscription.quotas, cloud, stopped: state.globalPaused, autoBuy, recent, settings: { autoReplyEnabled: st.org.settings.automation.autoReply.enabled, negotiationEnabled: st.org.settings.automation.negotiation.enabled, soldMessageEnabled: st.org.settings.automation.afterSale.soldMessage.enabled } }),
      simulated: true,
    };
  }
  /** « Tout arrêter » : même coupe-circuit que l'arrêt global (titulaire et administrateur). */
  async stopBots(): Promise<BotSummary> {
    this.requireCan("automations.write", "Seuls le titulaire et les administrateurs peuvent tout arrêter.");
    const was = this.s.automation.globalPaused;
    this.s.automation = { globalPaused: true, pausedAt: was ? this.s.automation.pausedAt : this.now() };
    this.audit("bot.stopped", "organization", this.s.org.id, { alreadyStopped: was });
    this.persist();
    return this.botSummary();
  }
  async resumeBots(): Promise<BotSummary> {
    this.requireCan("automations.write", "Seuls le titulaire et les administrateurs peuvent reprendre.");
    const was = this.s.automation.globalPaused;
    this.s.automation = { globalPaused: false, pausedAt: null };
    this.audit("bot.resumed", "organization", this.s.org.id, { wasStopped: was });
    this.persist();
    return this.botSummary();
  }
  private async executeJob(job: Job): Promise<void> {
    const rule = this.s.rules.find((r) => r.id === job.ruleId);
    // Le compte a pu passer en « Perso » entre la planification et la validation : on n'agit pas.
    const personal = this.personalAccountIds();
    const target = typeof job.payload.conversationId === "string" ? this.s.conversations.find((c) => c.id === job.payload.conversationId) : typeof job.payload.itemId === "string" ? this.s.items.find((i) => i.id === job.payload.itemId) : undefined;
    if (target?.connectionId && personal.has(target.connectionId)) {
      job.status = "skipped";
      job.result = { reason: PERSONAL_ACCOUNT_SKIP };
      job.finishedAt = this.now();
      job.updatedAt = job.finishedAt;
      return;
    }
    if (job.runsIn === "cloud") {
      // Exécutée par Selio Cloud (simulé dans la démonstration : rien ne touche Vinted), jamais ici.
      job.status = "queued";
      job.result = { ...(job.result ?? {}), awaitingCloud: true, note: "À exécuter par Selio Cloud." };
      job.updatedAt = this.now();
      return;
    }
    job.status = "running";
    job.startedAt = this.now();
    job.attempts += 1;
    const conversationId = typeof job.payload.conversationId === "string" ? job.payload.conversationId : null;
    const itemId = typeof job.payload.itemId === "string" ? job.payload.itemId : null;
    try {
      if (job.kind === "automation.send_message" && conversationId && rule) {
        const conv = this.convById(conversationId);
        const customer = this.customerById(conv.customerId);
        const item = conv.itemId ? this.s.items.find((i) => i.id === conv.itemId) : null;
        const body = typeof job.payload.body === "string" ? job.payload.body : renderTemplate(rule.config.template ?? "Bonjour {{prenom}}, merci pour votre message.", { prenom: customer.displayName.split(" ")[0], article: item?.title ?? "l'article" });
        // Brouillon déjà préparé (relance) : on envoie le texte tel que le vendeur l'a validé ou corrigé.
        const prepared = typeof job.payload.draftMessageId === "string" ? this.s.messages.find((x) => x.id === job.payload.draftMessageId && x.conversationId === conversationId && (x.status === "draft" || x.status === "failed")) : undefined;
        const draft: Message = prepared ?? { id: newId(), orgId: this.s.org.id, conversationId, direction: "outbound", source: "automation", status: "draft", body, offerCents: typeof job.payload.offerCents === "number" ? job.payload.offerCents : null, aiRequestId: null, ruleId: rule.id, externalRef: null, error: null, simulated: false, createdAt: this.now(), sentAt: null, readAt: null };
        if (!prepared) this.s.messages.push(draft);
        const sent = await this.sendMessage(draft.id);
        if (sent.status !== "sent") throw new Error(sent.error ?? "Envoi refusé");
        job.result = { messageId: sent.id, simulated: sent.simulated };
      } else if (job.kind === "automation.evaluate" && itemId && rule && CLOSED_RULE_KINDS.includes(rule.kind)) {
        // Règle fermée : la tâche ne touche jamais au prix (même règle que le serveur).
        job.result = { closed: true };
      } else {
        job.result = { noop: true };
      }
      job.status = "succeeded";
      job.error = null;
      this.usage("automation.action", { jobId: job.id });
    } catch (e) {
      job.error = e instanceof Error ? e.message : String(e);
      job.status = job.attempts >= job.maxAttempts ? "failed" : "queued";
      if (job.status === "queued") job.scheduledFor = new Date(this.clock().getTime() + 60_000 * 2 ** job.attempts).toISOString();
    }
    job.finishedAt = this.now();
    job.updatedAt = job.finishedAt;
  }
  async runRuleNow(id: string): Promise<{ evaluated: number; created: number; skipped: { reason: string; count: number }[] }> {
    const st = this.s;
    const rule = st.rules.find((r) => r.id === id);
    if (!rule) throw new DataError("not_found", "Règle introuvable", 404);
    const now = this.clock();
    const skipped = new Map<string, number>();
    const skip = (r: string) => skipped.set(r, (skipped.get(r) ?? 0) + 1);
    const today = localDayKey(now, rule.schedule.timezone);
    const actionsToday = st.jobs.filter((j) => j.ruleId === rule.id && j.status === "succeeded" && localDayKey(new Date(j.createdAt), rule.schedule.timezone) === today).length;
    let evaluated = 0, created = 0;
    const targets: { targetId: string; payload: Record<string, unknown>; kind: Job["kind"] }[] = [];
    const personal = this.personalAccountIds();
    if (rule.kind === "follow_up_24h") return this.runFollowUp24h(rule, now);
    if (rule.kind === "reply_on_new_message" || rule.kind === "follow_up_no_reply" || rule.kind === "auto_negotiate" || rule.kind === "post_sale_message") {
      for (const conv of st.conversations.filter((c) => c.status === "open")) {
        evaluated++;
        if (conv.connectionId && personal.has(conv.connectionId)) { skip(PERSONAL_ACCOUNT_SKIP); continue; }
        const msgs = st.messages.filter((m) => m.conversationId === conv.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        const last = msgs[msgs.length - 1];
        if (!last) continue;
        if (rule.kind === "reply_on_new_message" && !(last.direction === "inbound" && conv.unreadCount > 0)) { skip("Pas de nouveau message non lu"); continue; }
        if (rule.kind === "follow_up_no_reply") {
          const hours = (now.getTime() - new Date(last.createdAt).getTime()) / 3_600_000;
          if (!(last.direction === "outbound" && hours >= (rule.config.delayHours ?? 48))) { skip("Délai de relance non atteint"); continue; }
        }
        if (rule.kind === "auto_negotiate") {
          const offer = this.lastOffer(conv);
          if (!offer || last.direction !== "inbound" || !last.offerCents) { skip("Aucune offre à traiter"); continue; }
          const ev = offer.evaluation;
          if (ev.decision === "hold" || ev.decision === "escalate") { skip(`Politique : ${ev.decision}`); continue; }
          const customer = this.customerById(conv.customerId);
          const fmt = (c: number) => (c / 100).toFixed(2).replace(".", ",") + " €";
          const body = ev.decision === "accept" ? `Bonjour ${customer.displayName.split(" ")[0]}, c'est d'accord pour ${fmt(offer.offerCents)}. Faites l'offre sur l'annonce et je l'accepte.` : ev.decision === "counter" ? `Bonjour ${customer.displayName.split(" ")[0]}, merci pour votre proposition. ${counterOfferWording(ev.counterCents!, ev.floorCents)}` : `Bonjour ${customer.displayName.split(" ")[0]}, merci pour l'intérêt. Je ne peux pas descendre à ce prix, l'article reste disponible au prix affiché.`;
          targets.push({ targetId: conv.id, kind: "automation.send_message", payload: { conversationId: conv.id, customerId: conv.customerId, body, offerCents: ev.decision === "counter" ? ev.counterCents : ev.decision === "accept" ? offer.offerCents : null, decision: ev.decision, reasons: ev.reasons, ruleName: rule.name } });
          continue;
        }
        if (rule.kind === "post_sale_message") {
          const order = st.orders.find((o) => o.conversationId === conv.id || (o.customerId === conv.customerId && o.itemId === conv.itemId));
          if (!order || (order.status !== "paid" && order.status !== "shipped")) { skip("Pas de vente récente"); continue; }
        }
        targets.push({ targetId: conv.id, kind: "automation.send_message", payload: { conversationId: conv.id, customerId: conv.customerId, ruleName: rule.name } });
      }
    } else if (CLOSED_RULE_KINDS.includes(rule.kind)) {
      skip("Baisses de prix à pourcentage fixe fermées : le prix d'une republication est décidé par l'IA");
    } else if (rule.kind === "relist_stale") {
      for (const item of st.items.filter((i) => i.status === "listed")) {
        evaluated++;
        if (item.connectionId && personal.has(item.connectionId)) { skip(PERSONAL_ACCOUNT_SKIP); continue; }
        if (daysInStock(item, now) < (rule.config.staleDays ?? 45)) { skip("Article pas encore dormant"); continue; }
        targets.push({ targetId: item.id, kind: "automation.evaluate", payload: { itemId: item.id, ruleName: rule.name } });
      }
    }
    let actions = actionsToday;
    const previous = st.jobs.filter((j) => j.ruleId === rule.id && j.status !== "cancelled" && localDayKey(new Date(j.createdAt), rule.schedule.timezone) === today).map((j) => new Date(j.createdAt).getTime());
    let lastActionAt: Date | null = previous.length ? new Date(Math.max(...previous)) : null;
    for (const t of targets) {
      const customerId = typeof t.payload.customerId === "string" ? t.payload.customerId : null;
      const actionsForCustomer = customerId ? st.jobs.filter((j) => j.ruleId === rule.id && j.payload.customerId === customerId && localDayKey(new Date(j.createdAt), rule.schedule.timezone) === today && j.status !== "cancelled").length : undefined;
      const gate = gateRule({ rule, globalPaused: st.automation.globalPaused, now, actionsToday: actions, actionsTodayForCustomer: actionsForCustomer, lastActionAt });
      if (!gate.allowed) { skip(gate.reason); continue; }
      const dedupeKey = jobDedupeKey(rule, t.targetId, now);
      if (st.jobs.some((j) => j.dedupeKey === dedupeKey)) { skip("Déjà planifié aujourd'hui (idempotence)"); continue; }
      const job: Job = { id: newId(), orgId: st.org.id, kind: t.kind, status: rule.requiresApproval ? "awaiting_approval" : "queued", dedupeKey, ruleId: rule.id, payload: t.payload, result: null, error: null, attempts: 0, maxAttempts: 3, runsIn: rule.runsIn, scheduledFor: this.now(), startedAt: null, finishedAt: null, createdAt: this.now(), updatedAt: this.now() };
      st.jobs.unshift(job);
      created++;
      actions++;
      lastActionAt = now;
      if (job.status === "queued") await this.executeJob(job);
    }
    rule.lastRunAt = this.now();
    this.audit("rule.run", "automation_rule", rule.id, { evaluated, created });
    this.persist();
    return { evaluated, created, skipped: [...skipped.entries()].map(([reason, count]) => ({ reason, count })) };
  }
  /**
   * Relance après 24 h (§5.12), comme le serveur : une seule par conversation sans réponse (toutes règles de
   * relance, tâches de tout statut), aux heures actives de la règle, jamais sur un article vendu ; offre Pro,
   * Agence sans Cloud actif, ou « validation avant envoi » → brouillon à valider (tâche « awaiting_approval »,
   * `payload.draftMessageId`) ; Agence avec Cloud actif et sans validation → tâche confiée à Selio Cloud.
   */
  private runFollowUp24h(rule: AutomationRule, now: Date): { evaluated: number; created: number; skipped: { reason: string; count: number }[] } {
    const st = this.s;
    this.settleSubscription();
    const gate = gateRule({ rule, globalPaused: st.automation.globalPaused, now, actionsToday: 0, lastActionAt: null });
    if (!gate.allowed) return { evaluated: 0, created: 0, skipped: [{ reason: gate.reason, count: 1 }] };
    const activeCloudConnections = new Set(this.cloud().accounts.filter((a) => a.status === "active" && a.hasSession).map((a) => a.connectionId));
    const { planned, skipped, evaluated } = planFollowUps({
      rule, conversations: st.conversations, messages: st.messages, customers: st.customers, items: st.items, orders: st.orders, rules: st.rules,
      plan: st.subscription.plan, template: st.org.settings.automation.negotiation.messages.followUp, personal: this.personalAccountIds(),
      jobs: st.jobs, activeCloudConnections, now,
    });
    let created = 0;
    for (const p of planned.slice(0, rule.limits.maxPerDay)) {
      const at = this.now();
      const payload: Record<string, unknown> = { conversationId: p.conversationId, customerId: p.customerId, body: p.body, followUp: true, followUpMode: p.action === "cloud" ? (p.approval ? "cloud_after_approval" : "cloud") : "draft", reason: p.reason, ruleName: rule.name };
      if (p.approval) {
        const draft: Message = { id: newId(), orgId: st.org.id, conversationId: p.conversationId, direction: "outbound", source: "automation", status: "draft", body: p.body, offerCents: null, aiRequestId: null, ruleId: rule.id, externalRef: null, error: null, simulated: false, createdAt: at, sentAt: null, readAt: null };
        st.messages.push(draft);
        payload.draftMessageId = draft.id;
      }
      const job: Job = { id: newId(), orgId: st.org.id, kind: "automation.send_message", status: p.approval ? "awaiting_approval" : "queued", dedupeKey: p.dedupeKey, ruleId: rule.id, payload, result: null, error: null, attempts: 0, maxAttempts: 3, runsIn: p.action === "cloud" ? "cloud" : "server", scheduledFor: at, startedAt: null, finishedAt: null, createdAt: at, updatedAt: at };
      st.jobs.unshift(job);
      created++;
    }
    rule.lastRunAt = this.now();
    this.audit("rule.run", "automation_rule", rule.id, { evaluated, created });
    this.persist();
    return { evaluated, created, skipped: [...skipped.entries()].map(([reason, count]) => ({ reason, count })) };
  }
  async listJobs(query: Partial<JobQuery>): Promise<Page<Job>> {
    let list = [...this.s.jobs];
    if (query.status) list = list.filter((j) => j.status === query.status);
    if (query.kind) list = list.filter((j) => j.kind === query.kind);
    if (query.ruleId) list = list.filter((j) => j.ruleId === query.ruleId);
    list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return paginate(list, query.page, query.pageSize);
  }
  async approveJob(id: string): Promise<Job> {
    const job = this.s.jobs.find((j) => j.id === id);
    if (!job) throw new DataError("not_found", "Tâche introuvable", 404);
    if (job.status !== "awaiting_approval") throw new DataError("conflict", "Cette tâche n'attend pas de validation.", 409);
    await this.executeJob(job);
    this.audit("job.approved", "job", id, { status: job.status });
    this.persist();
    return job;
  }
  async cancelJob(id: string): Promise<Job> {
    const job = this.s.jobs.find((j) => j.id === id);
    if (!job) throw new DataError("not_found", "Tâche introuvable", 404);
    if (job.status === "succeeded" || job.status === "running") throw new DataError("conflict", "Impossible d'annuler une tâche terminée ou en cours.", 409);
    job.status = "cancelled";
    job.updatedAt = this.now();
    this.audit("job.cancelled", "job", id, {});
    this.persist();
    return job;
  }
  async retryJob(id: string): Promise<Job> {
    const job = this.s.jobs.find((j) => j.id === id);
    if (!job) throw new DataError("not_found", "Tâche introuvable", 404);
    if (job.status !== "failed") throw new DataError("conflict", "Seule une tâche en échec peut être relancée.", 409);
    job.attempts = 0;
    await this.executeJob(job);
    this.audit("job.retried", "job", id, { status: job.status });
    this.persist();
    return job;
  }

  // ---------- radar ----------
  /**
   * État Radar de la démonstration, créé au premier accès : champs des recherches complétés, une recherche
   * « en direct » SIMULÉE et ses mesures fictives (voir ./radar.ts). Enregistré sans réveiller l'interface.
   */
  private radar(): DemoRadarState {
    const st = this.s as DemoRadarHolder;
    if (!st.radar || st.radar.version !== 1) {
      st.radar = seedDemoRadar(st.searches, st.opportunities, this.clock());
      this.storage.save(st);
    }
    return st.radar;
  }
  private radarSettingsNow(): RadarSettings {
    return this.s.org.settings.radar ?? radarSettingsSchema.parse({});
  }
  private searchById(id: string): RadarSearch {
    this.radar();
    const s = this.s.searches.find((x) => x.id === id);
    if (!s) throw new DataError("not_found", "Recherche introuvable", 404);
    return s;
  }
  /** Vue d'une recherche : facteur courant et intervalle effectif (Radar Auto n'est jamais actif en démonstration sans verrou serveur). */
  private searchView(s: RadarSearch): RadarSearch {
    const { factor, intervalSeconds } = searchIntervalSeconds(s, this.clock(), this.radarAutoActive());
    return { ...s, slowdownFactor: factor, intervalSeconds };
  }
  /** Mêmes contrôles que le serveur : 3 recherches prioritaires au plus, compte lu = compte Achat actif. */
  private validateSearch(input: { priority: boolean; connectionId: string | null }, id: string | null): void {
    if (input.priority && !canAddPriority(this.s.searches, id)) throw new DataError("validation", `${RADAR_MAX_PRIORITY_SEARCHES} recherches prioritaires au plus par organisation (achat automatique).`, 400);
    if (input.connectionId) {
      const c = this.s.connections.find((x) => x.id === input.connectionId);
      if (!c || c.usage !== "purchase" || !isActiveAccount(c)) throw new DataError("validation", "Le compte lu par Radar doit être un compte Vinted « Achat » actif (jamais un compte Perso ni un compte de vente).", 400);
    }
  }
  async listSearches(): Promise<RadarSearch[]> {
    this.radar();
    return this.s.searches.map((s) => this.searchView(s));
  }
  async createSearch(input: RadarSearchCreate): Promise<RadarSearch> {
    this.radar();
    const parsed = radarSearchCreateSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", "Recherche invalide", 400, parsed.error.flatten());
    this.validateSearch(parsed.data, null);
    const now = this.now();
    const s: RadarSearch = withSearchDefaults({ ...parsed.data, provider: parsed.data.source === "cloud" ? "vinted" : "demo", id: newId(), orgId: this.s.org.id, lastRunAt: null, createdAt: now, updatedAt: now } as RadarSearch);
    this.s.searches.unshift(s);
    this.audit("radar.search_created", "radar_search", s.id, { source: s.source, priority: s.priority });
    this.persist();
    return this.searchView(s);
  }
  async updateSearch(id: string, input: Partial<RadarSearchCreate>): Promise<RadarSearch> {
    const s = this.searchById(id);
    const merged = radarSearchCreateSchema.safeParse({ ...s, ...input, criteria: { ...s.criteria, ...(input.criteria ?? {}) } });
    if (!merged.success) throw new DataError("validation", "Recherche invalide", 400, merged.error.flatten());
    this.validateSearch(merged.data, id);
    Object.assign(s, merged.data, { provider: merged.data.source === "cloud" ? "vinted" : "demo", updatedAt: this.now() });
    this.persist();
    return this.searchView(s);
  }
  async deleteSearch(id: string): Promise<void> {
    this.s.searches = this.s.searches.filter((s) => s.id !== id);
    this.s.opportunities = this.s.opportunities.filter((o) => o.searchId !== id);
    this.audit("radar.search_deleted", "radar_search", id, {});
    this.persist();
  }
  /** Lecture en direct : compte Achat relié au Cloud de la démonstration (actif, session, accord). */
  private async liveReadinessFor(search: RadarSearch | null) {
    const cloud = this.cloud();
    const consent = await this.cloudConsentView();
    return liveReadiness({ search, connections: this.s.connections, cloudAccounts: cloud.accounts, consent, autoBuyConnectionId: this.s.org.settings.autoBuy.connectionId });
  }
  /**
   * Analyse : le simulateur, ou une lecture « en direct » SIMULÉE (aucune page Vinted lue). Comme le
   * serveur, la lecture en direct exige le compte Achat relié au Cloud (sinon refus avec l'explication),
   * respecte l'arrêt global et le rythme (× facteur de ralentissement).
   */
  async runSearch(id: string): Promise<RadarRunResult> {
    const st = this.s;
    const search = this.searchById(id);
    const now = this.clock();
    const live = search.source === "cloud";
    const { factor, intervalSeconds } = searchIntervalSeconds(search, now, this.radarAutoActive());
    const last = search.lastReadAt ?? search.lastRunAt;
    const nextReadAt = last ? new Date(new Date(last).getTime() + intervalSeconds * 1000) : now;
    const skip = (skipped: string, message: string): RadarRunResult => ({ found: 0, autoBought: 0, source: "cloud", outcome: null, skipped, message, factor, intervalSeconds, nextReadAt: nextReadAt.toISOString(), simulated: true });
    if (live) {
      if (st.automation.globalPaused) return skip("global_pause", "Arrêt global des automatisations : aucune lecture en direct.");
      if (nextReadAt.getTime() > now.getTime()) return skip("too_soon", `Prochaine lecture possible dans ${formatDuration((nextReadAt.getTime() - now.getTime()) / 1000)} (rythme de ${formatDuration(intervalSeconds)}${factor > 1 ? `, ralenti × ${factor} après un blocage` : ""}).`);
      const ready = await this.liveReadinessFor(search);
      if (!ready.ready) throw new DataError("radar_live_requires_cloud", ready.problem ?? RADAR_LIVE_REQUIRES_CLOUD, 409, { reason: "not_ready" });
    }
    await this.delay(500);
    const found = this.simulateFind(search, now, live);
    search.lastRunAt = this.now();
    search.lastReadAt = search.lastRunAt;
    if (live) {
      search.pagesRead += 1;
      recordDemoRead(this.radar(), now);
    } else {
      this.usage("connector.sync", { kind: "radar", searchId: id });
    }
    this.audit("radar.run", "radar_search", id, { found, source: search.source, simulated: true });
    this.persist();
    const auto = st.org.settings.autoBuy.enabled ? await this.runAutoBuy() : null;
    const after = searchIntervalSeconds(search, now, this.radarAutoActive());
    return {
      found, autoBought: auto?.bought ?? 0, source: search.source, outcome: "ok", skipped: null, factor: after.factor, intervalSeconds: after.intervalSeconds,
      nextReadAt: new Date(now.getTime() + after.intervalSeconds * 1000).toISOString(), paused: false, simulated: true,
      ...(live ? { message: "Lecture en direct SIMULÉE (démonstration) : aucune page Vinted n'a été lue." } : {}),
    };
  }
  /** Affaires du simulateur (vraies photos, annonces fictives) ; en direct simulé, datées de leur « publication ». */
  private simulateFind(search: RadarSearch, now: Date, live: boolean): number {
    const st = this.s;
    const rnd = seededRandom(hashString(search.id + localDayKey(now, st.org.settings.timezone) + st.opportunities.length));
    // Annonces réelles (vraies photos) correspondant aux critères de la recherche.
    const wanted = search.criteria.brands.map((b) => b.toLowerCase());
    const pool = DEAL_ENTRIES.filter((e) => (!wanted.length || wanted.includes((e.brand ?? "").toLowerCase())) && (!search.criteria.categories.length || search.criteria.categories.includes(e.category)));
    const candidates = pool.length ? pool : DEAL_ENTRIES;
    const comps = this.comparables();
    const count = 1 + Math.floor(rnd() * 3);
    let found = 0;
    for (let i = 0; i < count; i++) {
      const entry = candidates[Math.floor(rnd() * candidates.length)]!;
      const brand = entry.brand ?? search.criteria.brands[0] ?? null;
      const category = entry.category;
      const conditions = search.criteria.conditions.length ? search.criteria.conditions : (["very_good", "good", "satisfactory"] as const);
      const condition = conditions[Math.floor(rnd() * conditions.length)]!;
      const priceCents = Math.round((search.criteria.maxPriceCents * (0.5 + rnd() * 0.6)) / 100) * 100;
      const shippingCents = 450 + Math.floor(rnd() * 3) * 100;
      const size = entry.size ?? (search.criteria.sizes.length ? search.criteria.sizes[Math.floor(rnd() * search.criteria.sizes.length)]! : "M");
      // En direct, l'annonce vient d'être publiée (30 s à 3 min avant la lecture) ; le simulateur remonte jusqu'à 20 h.
      const seenAt = new Date(now.getTime() - (live ? (30 + Math.floor(rnd() * 150)) * 1000 : Math.floor(rnd() * 20) * 3_600_000)).toISOString();
      const photoCount = 1 + Math.floor(rnd() * 8);
      const sellerRating = Math.round((3.6 + rnd() * 1.4) * 10) / 10;
      const sellerReviews = Math.floor(rnd() * 180);
      const est = estimateResale({ priceCents, brand, category, condition }, comps);
      const scored = scoreOpportunity({ priceCents, shippingCents, seenAt }, est, search, 0, now, { condition, photoCount, sellerRating, sellerReviews, fees: st.org.settings.buyerFees });
      const title = entry.title;
      const dedupe = `${search.id}:${title}:${priceCents}`;
      if (st.opportunities.some((o) => o.searchId === search.id && `${search.id}:${o.title}:${o.observed.priceCents}` === dedupe)) continue;
      const photoUrl = entry.photos[0]!;
      const ref = Math.floor(rnd() * 90000);
      st.opportunities.unshift({
        id: newId(), orgId: st.org.id, searchId: search.id, title,
        observed: {
          priceCents, shippingCents, brand, size, condition, category, sellerHandle: `vendeur_${Math.floor(rnd() * 900 + 100)}`, sellerRating, sellerReviews, photoUrl, photoCount, url: `https://demo.invalid/items/${ref}`, seenAt, source: "demo_simulator",
          ...(live ? { externalRef: String(4_100_000_000 + ref), publishedAt: seenAt, detectedAt: now.toISOString() } : {}),
        },
        estimate: { resalePriceCents: est.resalePriceCents, expectedFeesCents: 0, marginCents: scored.marginCents, marginRate: scored.marginRate, confidence: est.confidence, method: est.method, comparableCount: est.comparableCount },
        score: scored.score, reasons: scored.reasons, breakdown: scored.breakdown, status: "new", createdAt: seenAt, updatedAt: this.now(),
      });
      found++;
    }
    return found;
  }
  async listOpportunities(query: { searchId?: string; status?: Opportunity["status"] }): Promise<Opportunity[]> {
    this.radar();
    let list = this.s.opportunities;
    if (query.searchId) list = list.filter((o) => o.searchId === query.searchId);
    if (query.status) list = list.filter((o) => o.status === query.status);
    return rankOpportunities(list);
  }
  async getOpportunity(id: string): Promise<OpportunityDetail> {
    this.radar();
    const o = this.s.opportunities.find((x) => x.id === id);
    if (!o) throw new DataError("not_found", "Affaire introuvable", 404);
    const search = this.s.searches.find((x) => x.id === o.searchId);
    const purchase = this.s.purchases.find((p) => p.opportunityId === o.id && p.status !== "cancelled" && p.status !== "blocked") ?? null;
    // Annonces de démonstration : adresse fictive (demo.invalid), jamais un lien Vinted.
    return { ...o, search: search ? { id: search.id, name: search.name, source: search.source } : null, purchase, itemUrl: vintedListingUrl(o.observed.url) };
  }
  async setOpportunityStatus(id: string, status: Opportunity["status"]): Promise<Opportunity> {
    const o = this.s.opportunities.find((x) => x.id === id);
    if (!o) throw new DataError("not_found", "Opportunité introuvable", 404);
    if (!(OPPORTUNITY_STATUSES as readonly string[]).includes(status)) throw new DataError("validation", "Statut inconnu", 400);
    o.status = status;
    o.updatedAt = this.now();
    this.persist();
    return o;
  }
  /** Mesures : « à mesurer » sans recherche en direct ; sinon chiffres FICTIFS marqués « démo ». */
  async radarMetrics(days?: number): Promise<RadarMetricsView> {
    const radar = this.radar();
    return demoRadarMetrics({ searches: this.s.searches, opportunities: this.s.opportunities, purchases: this.s.purchases, state: radar, now: this.clock(), days });
  }
  /** Réglages Radar et Radar Auto : activer Radar Auto exige le verrou serveur (fermé en démonstration). */
  async updateRadarSettings(input: RadarSettingsUpdate): Promise<RadarSettingsResult> {
    const st = this.s;
    this.requireCan("radar.write", "Votre rôle ne permet pas de modifier les réglages du Radar.");
    const parsed = radarSettingsUpdateSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", "Réglages Radar invalides", 400, parsed.error.flatten());
    if (parsed.data.autoBuy) this.requireCan("purchase.execute", "Seul le propriétaire peut modifier l'achat automatique.");
    const radar = { ...this.radarSettingsNow(), ...(parsed.data.radar ?? {}) };
    const autoBuy = { ...st.org.settings.autoBuy, ...(parsed.data.autoBuy ?? {}) };
    if (autoBuy.enabled && !st.org.settings.autoBuy.enabled) {
      const server = this.radarAutoServerGate();
      if (!server.allowed) throw new DataError("radar_auto_disabled", server.reason!, 403, { notice: RADAR_AUTO_SHARED_ADDRESS_NOTICE });
      autoBuy.enabledAt = this.now();
      autoBuy.enabledBy = st.user.id;
    }
    if (parsed.data.autoBuy?.connectionId) {
      const c = st.connections.find((x) => x.id === parsed.data.autoBuy!.connectionId);
      if (!c || c.usage !== "purchase" || !isActiveAccount(c)) throw new DataError("validation", "L'achat automatique n'utilise qu'un compte Vinted « Achat » actif (jamais un compte Perso).", 400);
    }
    st.org = { ...st.org, settings: { ...st.org.settings, radar, autoBuy }, updatedAt: this.now() };
    this.audit("radar.settings_updated", "organization", st.org.id, { radar: parsed.data.radar ?? null, autoBuy: parsed.data.autoBuy ?? null });
    this.persist();
    return { radar, autoBuy };
  }

  // ---------- achat assisté ----------
  async listPurchaseRequests() {
    return [...this.s.purchases].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((p) => ({ ...p, opportunity: this.s.opportunities.find((o) => o.id === p.opportunityId) ?? null }));
  }
  async createPurchaseRequest(input: { opportunityId: string; maxPriceCents: number; budgetCents: number }): Promise<PurchaseRequest> {
    const opp = this.s.opportunities.find((o) => o.id === input.opportunityId);
    if (!opp) throw new DataError("not_found", "Opportunité introuvable", 404);
    const dedupeKey = `purchase:${opp.id}`;
    const existing = this.s.purchases.find((p) => p.dedupeKey === dedupeKey && p.status !== "cancelled" && p.status !== "blocked");
    if (existing) throw new DataError("conflict", "Une demande d'achat existe déjà pour cette opportunité (prévention des doublons).", 409, { existingId: existing.id });
    const now = this.now();
    const p: PurchaseRequest = { id: newId(), orgId: this.s.org.id, opportunityId: opp.id, dedupeKey, maxPriceCents: input.maxPriceCents, budgetCents: input.budgetCents, status: "awaiting_confirmation", mode: "manual", connectionId: this.purchaseAccount()?.id ?? null, cancelableUntil: null, checks: [], realPurchaseEnabled: false, confirmedAt: null, executedAt: null, resultNote: null, createdAt: now, updatedAt: now };
    this.s.purchases.unshift(p);
    this.audit("purchase.requested", "purchase_request", p.id, {});
    this.persist();
    return p;
  }
  /**
   * Prix d'achat reporté dans Manager (même règle que le serveur) : article « en stock », prix d'achat =
   * total payé, étiquette « radar », historique qui garde le lien vers l'affaire et la demande d'achat.
   */
  private reportToManager(p: PurchaseRequest, opp: Opportunity, totalCents: number, at: string): string {
    const st = this.s;
    const parsed = inventoryItemCreateSchema.parse({ title: opp.title.slice(0, 200), brand: opp.observed.brand, size: opp.observed.size, category: opp.observed.category ?? "other", condition: opp.observed.condition ?? "good", purchasePriceCents: totalCents, status: "in_stock", tags: ["radar"], purchasedAt: at });
    const item: InventoryItem = { ...parsed, id: newId(), orgId: st.org.id, sku: parsed.sku || nextSku(parsed.category, st.items.map((i) => i.sku)), listedAt: null, soldAt: null, archivedAt: null, createdAt: at, updatedAt: at };
    st.items.unshift(item);
    this.logEvent(item.id, "created", { source: { from: null, to: "radar" }, opportunityId: { from: null, to: opp.id }, purchaseRequestId: { from: null, to: p.id } }, "Acheté avec Selio Bot : prix d'achat reporté.");
    this.audit("item.created", "inventory_item", item.id, { source: "radar" });
    return item.id;
  }
  /**
   * Report d'un achat fait À LA MAIN par le client (même règle que le serveur) : seul l'anti-doublon
   * bloque ; budget de la recherche et marge estimée ne sont que des avertissements ; prix saisi par le
   * client (port compris) ou, à défaut, coût estimé de l'affaire.
   */
  async confirmPurchaseRequest(id: string, opts: { paidCents?: number | null } = {}): Promise<PurchaseRequest> {
    const p = this.s.purchases.find((x) => x.id === id);
    if (!p) throw new DataError("not_found", "Demande introuvable", 404);
    if (p.status !== "awaiting_confirmation") throw new DataError("conflict", "Cette demande n'est plus en attente de confirmation.", 409);
    if (this.s.purchases.some((x) => x.id !== p.id && x.opportunityId === p.opportunityId && x.status !== "cancelled" && x.status !== "blocked")) throw new DataError("conflict", "Une demande d'achat existe déjà pour cette affaire (prévention des doublons).", 409);
    const paid = opts.paidCents ?? null;
    if (paid !== null && (!Number.isInteger(paid) || paid < 0 || paid > 1_000_000)) throw new DataError("validation", "Prix payé invalide (centimes, de 0 à 10 000 €).", 400);
    const opp = this.s.opportunities.find((o) => o.id === p.opportunityId)!;
    p.confirmedAt = this.now();
    const checks = runPurchaseChecks({ opportunity: opp, request: p, spentTodayCents: 0, dailyBudgetCents: Number.MAX_SAFE_INTEGER, duplicateExists: false, connectorAllowsPurchase: false, fees: this.s.org.settings.buyerFees })
      .filter((c) => c.code === "price_within_max" || c.code === "within_request_budget" || c.code === "margin_positive");
    p.checks = checks.map(({ code, ok, label }) => ({ code, ok, label }));
    const warnings = checks.filter((c) => !c.ok).map((c) => c.label);
    const totalCents = paid ?? purchaseCost(opp.observed, this.s.org.settings.buyerFees).totalCents;
    p.status = "simulated";
    p.executedAt = this.now();
    p.totalCents = totalCents;
    p.reportedItemId = this.reportToManager(p, opp, totalCents, p.confirmedAt);
    p.resultNote = `Acheté par vous sur Vinted : Selio n'a rien payé ni commandé. Prix d'achat ${paid === null ? "estimé" : "saisi"} reporté dans Manager (article en stock) pour suivre la marge.${warnings.length ? ` À vérifier : ${warnings.join(" ; ")}.` : ""}`.slice(0, 500);
    opp.status = "purchased";
    opp.updatedAt = this.now();
    p.updatedAt = this.now();
    this.audit("purchase.confirmed", "purchase_request", id, { outcome: "reported", reportedItemId: p.reportedItemId, warnings: warnings.length });
    this.persist();
    return p;
  }
  async cancelPurchaseRequest(id: string): Promise<PurchaseRequest> {
    const p = this.s.purchases.find((x) => x.id === id);
    if (!p) throw new DataError("not_found", "Demande introuvable", 404);
    if (p.status === "cancelled") return p;
    if (p.status === "simulated" || p.status === "executed") {
      if (p.mode !== "auto") throw new DataError("conflict", "Cet achat a déjà été effectué : il ne peut plus être annulé depuis Selio.", 409);
      if (!canStillCancel(p.cancelableUntil, this.clock())) throw new DataError("conflict", "Le délai d'annulation de cet achat automatique est dépassé.", 409);
      const opp = this.s.opportunities.find((o) => o.id === p.opportunityId);
      if (opp) { opp.status = "dismissed"; opp.updatedAt = this.now(); }
      p.resultNote = "Achat automatique annulé dans le délai prévu (simulation).";
    } else if (p.status === "awaiting_3ds") {
      p.resultNote = "Achat abandonné pendant l'attente de la validation bancaire : vérifiez dans Vinted qu'aucune commande n'a été passée.";
    }
    p.status = "cancelled";
    p.updatedAt = this.now();
    this.audit("purchase.cancelled", "purchase_request", id, { mode: p.mode });
    this.persist();
    return p;
  }

  /** « 1 clic » : le client a acheté lui-même ; un clic crée la demande et la confirme (seul l'anti-doublon bloque), prix reporté dans Manager. */
  async quickBuy(opportunityId: string, opts: { paidCents?: number | null } = {}): Promise<PurchaseRequest> {
    const opp = this.s.opportunities.find((o) => o.id === opportunityId);
    if (!opp) throw new DataError("not_found", "Affaire introuvable", 404);
    const total = purchaseCost(opp.observed, this.s.org.settings.buyerFees).totalCents;
    const budget = this.s.searches.find((x) => x.id === opp.searchId)?.budgetCents ?? total;
    const req = await this.createPurchaseRequest({ opportunityId, maxPriceCents: Math.max(total, opts.paidCents ?? 0), budgetCents: budget });
    return this.confirmPurchaseRequest(req.id, opts);
  }

  /** Achat instantané (démonstration) : mêmes contrôles de limites que le serveur, achat simulé de bout en bout. */
  async instantBuy(opportunityId: string): Promise<PurchaseRequest> {
    const opp = this.s.opportunities.find((o) => o.id === opportunityId);
    if (!opp) throw new DataError("not_found", "Affaire introuvable", 404);
    const settings = this.s.org.settings.autoBuy;
    const total = purchaseCost(opp.observed, this.s.org.settings.buyerFees).totalCents;
    if (total > settings.maxItemCents) throw new DataError("instant_buy_unavailable", `Au-dessus de votre prix maximal par article (${(settings.maxItemCents / 100).toFixed(2).replace(".", ",")} €).`, 409);
    const p = await this.quickBuy(opportunityId);
    p.resultNote = "Démonstration : achat instantané simulé (aucun navigateur, aucun paiement). En vrai, Selio Cloud l'achète dans les 30 secondes avec votre porte-monnaie Vinted.";
    this.persist();
    return p;
  }

  /** Premier verrou de Radar Auto : le serveur de démonstration le garde FERMÉ (RADAR_AUTO_ENABLED=false). */
  private radarAutoServerGate(): { allowed: boolean; reason: string | null } {
    if (this.options.radarAutoServerEnabled === true) return { allowed: true, reason: null };
    return { allowed: false, reason: `L'achat automatique est désactivé sur le serveur (RADAR_AUTO_ENABLED) : ${RADAR_AUTO_SHARED_ADDRESS_NOTICE}` };
  }
  private radarAutoActive(): boolean {
    return this.radarAutoServerGate().allowed && this.s.org.settings.autoBuy.enabled;
  }
  /** Verrous de Radar Auto, mêmes clés et même ordre que le serveur : serveur, adresse partagée, organisation, Cloud, accord. */
  private async radarAutoLocks(): Promise<{ locks: RadarAutoLock[]; account: MarketplaceConnection | null }> {
    const st = this.s;
    const server = this.radarAutoServerGate();
    const ready = await this.liveReadinessFor(null);
    const consent = await this.cloudConsentView();
    // Comme le serveur : le verrou « Cloud » ne tient pas compte de l'accord (verrou à part).
    const cloudOk = ready.cloudAccount !== null && ready.cloudAccount.status === "active" && ready.cloudAccount.hasSession;
    const label = (key: string) => RADAR_AUTO_LOCK_LABELS[key] ?? key;
    const enabledAt = st.org.settings.autoBuy.enabledAt;
    const locks: RadarAutoLock[] = [
      { key: "server", ok: server.allowed, label: label("server"), detail: server.allowed ? "Ouvert sur ce serveur, pour les tests de l'équipe." : "Fermé : l'achat automatique est désactivé sur ce serveur (RADAR_AUTO_ENABLED=false)." },
      { key: "shared_address", ok: server.allowed, label: label("shared_address"), detail: RADAR_AUTO_SHARED_ADDRESS_NOTICE },
      { key: "organization", ok: st.org.settings.autoBuy.enabled, label: label("organization"), detail: st.org.settings.autoBuy.enabled ? `Activé${enabledAt ? ` le ${enabledAt}` : ""}.` : "Désactivé dans les réglages de l'achat automatique." },
      {
        key: "cloud", ok: cloudOk, label: label("cloud"),
        detail: cloudOk ? "Compte Achat actif dans Selio Cloud, session enregistrée."
          : !ready.account ? `${RADAR_LIVE_REQUIRES_CLOUD} : aucun compte Vinted « Achat » actif.`
          : ready.cloudAccount ? `${RADAR_LIVE_REQUIRES_CLOUD} : le compte « ${ready.account.label} » n'est pas actif dans le Cloud (connexion à faire, pause ou arrêt).`
          : `${RADAR_LIVE_REQUIRES_CLOUD} : le compte « ${ready.account.label} » n'est pas relié au Cloud.`,
      },
      { key: "consent", ok: consent.current, label: label("consent"), detail: consent.current ? "Accord accepté pour la version courante du texte." : "Accord Selio Cloud à accepter (ou à relire : le texte a changé)." },
    ];
    return { locks, account: ready.account };
  }
  async autoBuyStatus(): Promise<AutoBuyStatus> {
    const st = this.s;
    const { locks, account } = await this.radarAutoLocks();
    const reasons = locks.filter((l) => !l.ok).map((l) => `${l.label} : ${l.detail}`);
    if (st.automation.globalPaused) reasons.push("Arrêt global des automatisations.");
    return {
      active: reasons.length === 0,
      serverEnabled: this.radarAutoServerGate().allowed,
      orgEnabled: st.org.settings.autoBuy.enabled,
      realPurchase: false,
      locks,
      reasons,
      notice: RADAR_AUTO_SHARED_ADDRESS_NOTICE,
      account: account ? { id: account.id, label: account.label } : null,
      settings: st.org.settings.autoBuy,
      simulated: true,
      // Démonstration : l'achat instantané est montré, simulé de bout en bout (aucun navigateur, aucun paiement).
      instantAvailable: true,
      instantReasons: [],
    };
  }

  /**
   * Radar Auto (simulé) : derrière les mêmes verrous que le serveur ; un verrou fermé → `{ disabled, reasons }`
   * sans rien évaluer. Verrous levés (comptes de l'équipe) : affaires nouvelles au-dessus du seuil, dans les
   * garde-fous, achat SIMULÉ sans navigateur.
   */
  async runAutoBuy(): Promise<AutoBuyRunResult> {
    const st = this.s;
    const settings = st.org.settings.autoBuy;
    const { locks, account } = await this.radarAutoLocks();
    const base = { evaluated: 0, bought: 0, spentCents: 0, skipped: [] as { reason: string; count: number }[], account: account ? { id: account.id, label: account.label } : null, awaiting3ds: 0, realPurchase: false, notice: RADAR_AUTO_SHARED_ADDRESS_NOTICE };
    const reasons = locks.filter((l) => !l.ok).map((l) => `${l.label} : ${l.detail}`);
    if (st.automation.globalPaused) reasons.push("Arrêt global des automatisations.");
    if (reasons.length > 0) return { ...base, disabled: true, reasons };
    const via = account ? ` via le compte Achat « ${account.label} »` : "";
    const skipped = new Map<string, number>();
    let evaluated = 0, bought = 0, spentCents = 0;
    const candidates = [...st.opportunities].filter((o) => o.status === "new").sort((a, b) => b.score - a.score);
    for (const opp of candidates) {
      evaluated++;
      const decision = autoBuyDecision({ opportunity: opp, settings, fees: st.org.settings.buyerFees, spentTodayCents: this.spentToday(), alreadyPurchased: st.purchases.some((x) => x.opportunityId === opp.id && x.status !== "cancelled" && x.status !== "blocked") });
      if (!decision.buy) {
        const reason = /sous le seuil/.test(decision.reason) ? `Note sous le seuil de ${settings.threshold}` : decision.reason;
        skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
        continue;
      }
      const now = this.clock();
      const search = st.searches.find((x) => x.id === opp.searchId);
      const checks = runPurchaseChecks({ opportunity: opp, request: { maxPriceCents: decision.totalCents, budgetCents: search?.budgetCents ?? decision.totalCents, realPurchaseEnabled: false, confirmedAt: now.toISOString() }, spentTodayCents: this.spentToday(), dailyBudgetCents: settings.dailyCapCents, duplicateExists: false, connectorAllowsPurchase: false, fees: st.org.settings.buyerFees });
      const outcome = purchaseOutcome(checks, false);
      const p: PurchaseRequest = { id: newId(), orgId: st.org.id, opportunityId: opp.id, dedupeKey: `purchase:${opp.id}`, maxPriceCents: decision.totalCents, budgetCents: search?.budgetCents ?? decision.totalCents, status: outcome, mode: "auto", connectionId: account?.id ?? null, cancelableUntil: outcome === "blocked" ? null : cancelableUntil(now, settings), checks: checks.map(({ code, ok, label }) => ({ code, ok, label })), realPurchaseEnabled: false, confirmedAt: now.toISOString(), executedAt: outcome === "blocked" ? null : now.toISOString(), totalCents: outcome === "blocked" ? null : decision.totalCents, resultNote: outcome === "blocked" ? "Achat automatique bloqué par les contrôles." : `Achat automatique SIMULÉ${via} : ${decision.reason}. Aucun navigateur ouvert, aucun paiement. Annulable pendant ${settings.cancelWindowMinutes} min.`.slice(0, 500), createdAt: now.toISOString(), updatedAt: now.toISOString() };
      st.purchases.unshift(p);
      if (outcome !== "blocked") { opp.status = "purchased"; opp.updatedAt = this.now(); bought++; spentCents += decision.totalCents; }
      this.audit("purchase.auto", "purchase_request", p.id, { outcome, score: opp.score });
    }
    this.persist();
    return { ...base, evaluated, bought, spentCents, skipped: [...skipped.entries()].map(([reason, count]) => ({ reason, count })) };
  }
  /**
   * Paiement 3-D Secure validé par le client dans son application bancaire : la démonstration relit une
   * confirmation simulée (aucun code saisi, aucun paiement réel). Délai dépassé : achat abandonné.
   */
  async resumePurchase(id: string): Promise<ResumeResult> {
    const p = this.s.purchases.find((x) => x.id === id);
    if (!p) throw new DataError("not_found", "Demande introuvable", 404);
    if (p.status !== "awaiting_3ds") throw new DataError("conflict", "Cet achat n'attend pas de validation bancaire.", 409);
    const now = this.now();
    if (p.awaiting3dsUntil && p.awaiting3dsUntil <= now) {
      Object.assign(p, { status: "cancelled", awaiting3dsUntil: null, updatedAt: now, resultNote: `Validation bancaire non reçue en ${RADAR_3DS_TIMEOUT_MINUTES} min : achat abandonné. Vérifiez dans Vinted qu'aucune commande n'a été passée.` } satisfies Partial<PurchaseRequest>);
      this.persist();
      throw new DataError("conflict", "Le délai de validation bancaire est dépassé : l'achat a été abandonné. Vérifiez dans Vinted qu'aucune commande n'a été passée.", 409);
    }
    Object.assign(p, { status: "simulated", executedAt: now, awaiting3dsUntil: null, updatedAt: now, resultNote: "Validation bancaire reçue : achat SIMULÉ (démonstration), aucun paiement ni commande réels." } satisfies Partial<PurchaseRequest>);
    const opp = this.s.opportunities.find((o) => o.id === p.opportunityId);
    if (opp) { opp.status = "purchased"; opp.updatedAt = now; }
    this.audit("purchase.resumed", "purchase_request", id, { simulated: true });
    this.persist();
    return { purchase: p, queued: false };
  }

  // ---------- alertes Radar sur le téléphone (démonstration : rien n'est envoyé) ----------
  async pushConfig(): Promise<PushConfig> {
    return { enabled: false, publicKey: null, reason: "Démonstration : aucune notification ne part d'un serveur. Le test s'affiche sur cet appareil seulement.", simulated: true };
  }
  async listPushSubscriptions(): Promise<PushSubscriptionView[]> {
    return this.radar().pushSubscriptions.filter((s) => s.userId === this.s.user.id);
  }
  async subscribePush(input: PushSubscriptionInput): Promise<PushSubscriptionView> {
    const parsed = pushSubscriptionInputSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", "Abonnement aux notifications invalide", 400, parsed.error.flatten());
    const radar = this.radar();
    const existing = radar.pushSubscriptions.find((s) => s.endpoint === parsed.data.endpoint);
    const view: PushSubscriptionView = { id: existing?.id ?? newId(), orgId: this.s.org.id, userId: this.s.user.id, endpoint: parsed.data.endpoint, userAgent: parsed.data.userAgent?.slice(0, 120) ?? null, createdAt: existing?.createdAt ?? this.now(), lastUsedAt: null, failures: 0, disabledAt: null };
    radar.pushSubscriptions = [view, ...radar.pushSubscriptions.filter((s) => s.endpoint !== view.endpoint)];
    this.audit("radar.push.subscribed", "push_subscription", view.id, { simulated: true });
    this.persist();
    return view;
  }
  async unsubscribePush(endpoint: string): Promise<{ removed: boolean }> {
    const radar = this.radar();
    const before = radar.pushSubscriptions.length;
    radar.pushSubscriptions = radar.pushSubscriptions.filter((s) => !(s.endpoint === endpoint && s.userId === this.s.user.id));
    this.persist();
    return { removed: radar.pushSubscriptions.length < before };
  }
  async removePushSubscription(id: string): Promise<{ removed: boolean }> {
    const radar = this.radar();
    const before = radar.pushSubscriptions.length;
    radar.pushSubscriptions = radar.pushSubscriptions.filter((s) => !(s.id === id && s.userId === this.s.user.id));
    this.persist();
    return { removed: radar.pushSubscriptions.length < before };
  }
  /** Rien n'est envoyé : la page affiche `payload` sur cet appareil (notification locale si permise, sinon bandeau). */
  async testPush(): Promise<PushTestResult> {
    return { sent: 0, simulated: true, payload: { title: "Selio Bot : notification de test", body: "Démonstration : voici à quoi ressemble une alerte d'affaire sur votre téléphone.", url: "/app/radar" }, message: "Démonstration : rien n'est envoyé, la notification s'affiche sur cet appareil." };
  }

  // ---------- générateur d'annonces ----------
  async generateListing(input: ListingGenerationInput | StudioGenerateFromPrepInput): Promise<StudioDraft> {
    if (isFromPrepInput(input)) return this.generateFromPrep(input as StudioGenerateFromPrepInput);
    const parsed = listingGenerationInputSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", parsed.error.issues[0]?.message ?? "Demande invalide", 400, parsed.error.flatten());
    const req = this.studioGate();
    const { photos, hints } = parsed.data;
    // Jamais 12 photos en pleine taille : les 6 premières au plus (la première est la couverture), comme le serveur.
    const selected = photos.slice(0, STUDIO_MODEL_MAX_PHOTOS);
    const images = selected.map((p) => p.url.slice(p.url.indexOf(",") + 1));
    const fallback = (): ListingGenerationOutput => ({ title: [hints.brand, "Article", hints.size].filter(Boolean).join(" ") || "Article", description: "Article d'occasion en bon état. Complétez la marque, la taille et les mesures. Envoi soigné sous 48 h.", brand: hints.brand ?? null, category: "other", size: hints.size ?? null, condition: "good", colors: [], material: null, hashtags: [], confidence: 0.2 });
    const res = await this.ai.generateListing(this.s.org.id, { images, fileNames: selected.map((p) => p.alt), hints }, { fallback });
    req.status = "succeeded";
    req.validated = true;
    req.promptTokens = res.usage.promptTokens;
    req.outputTokens = res.usage.outputTokens;
    req.latencyMs = res.latencyMs;
    req.finishedAt = this.now();
    this.usage("ai.request", { requestId: req.id, kind: "listing_generation" });
    // Chaque annonce rédigée compte aussi dans le quota mensuel de Studio (page « Mon utilisation »).
    this.usage("studio.listing", { requestId: req.id });
    this.persist();
    const sentWarning = photos.length > selected.length ? [`${selected.length} photos sur ${photos.length} envoyées au modèle (${STUDIO_MODEL_MAX_PHOTOS} au plus par appel).`] : [];
    const draft = this.priceDraft(res.data, { source: res.source, provider: res.provider, model: res.model, latencyMs: res.latencyMs, warnings: [...res.warnings, ...sentWarning], purchasePriceCents: hints.purchasePriceCents ?? null, simulated: true });
    // Prix (§5.10) : comparables et modèle de démonstration, trois stratégies, explication par mon IA perso (simulée).
    const features = { title: res.data.title, brand: res.data.brand, category: res.data.category, size: res.data.size, material: res.data.material, color: res.data.colors[0] ?? null, condition: res.data.condition, photoCount: photos.length };
    const pricing = await explainDemoEstimate(features, demoEstimate(features, this.pricingPool()));
    if (pricing.method === "none" || !pricing.strategies) return { ...draft, pricing };
    // Plancher : prix d'achat + marge minimale quand il est connu, 1 € sinon (même règle que le serveur).
    const purchase = hints.purchasePriceCents ?? null;
    const floor = purchase && purchase > 0 ? suggestFloorPrice({ purchasePriceCents: purchase, purchaseFeesCents: 0 }, this.margin()) : 100;
    const lift = (c: number) => Math.max(floor, c);
    const s = pricing.strategies;
    const warnings = draft.warnings.filter((w) => !w.startsWith("Peu de ventes comparables"));
    if (s.fast < floor || s.standard < floor) warnings.push(`Prix relevé au plancher (${formatEurosFr(floor)} : prix d'achat et marge minimale).`);
    if (pricing.confidenceLevel === "low") warnings.push("Peu de ventes comparables : le prix conseillé est une estimation prudente, ajustez-le.");
    warnings.push("Le modèle de prix repose sur des données de démonstration.");
    return { ...draft, suggestedPriceCents: lift(s.standard), priceLowCents: lift(s.fast), priceHighCents: lift(s.max), priceMethod: PRICE_METHOD_LABELS[pricing.method], comparableCount: pricing.comparableCount, warnings, pricing };
  }
  /** Quotas Studio et IA avant tout appel (mêmes règles et messages que le serveur) ; rien n'est compté ici. */
  private studioGate(): AiRequest {
    const st = this.s;
    if (!st.org.settings.ai.enabled) throw new DataError("ai_unavailable", "L'assistant IA est désactivé dans les paramètres.", 409);
    const monthKey = this.now().slice(0, 7);
    const studioQuota = st.subscription.quotas.studioListingsPerMonth;
    if (studioQuota <= 0) throw new DataError("quota_exceeded", "Studio n'est pas inclus dans votre offre.", 402);
    const studioUsed = st.usage.filter((u) => u.kind === "studio.listing" && u.createdAt.startsWith(monthKey)).reduce((sum, u) => sum + u.quantity, 0);
    if (studioUsed >= studioQuota) throw new DataError("quota_exceeded", `Quota Studio du mois atteint (${studioQuota}).`, 402);
    const ai = this.aiMonth();
    if (ai.used >= ai.quota) throw new DataError("quota_exceeded", AI_BUSY_MESSAGE, 402);
    const req: AiRequest = { id: newId(), orgId: st.org.id, kind: "listing_generation", provider: "mock", model: "selio-mock-v1", status: "running", conversationId: null, itemId: null, promptTokens: 0, outputTokens: 0, latencyMs: 0, validated: false, rejectionReason: null, error: null, createdAt: this.now(), finishedAt: null };
    st.aiRequests.unshift(req);
    return req;
  }

  /** Annonce rédigée à partir d'une préparation validée (miroir de `generateFromPrep`) : rien n'est relu. */
  private async generateFromPrep(input: StudioGenerateFromPrepInput): Promise<StudioDraft> {
    const studio = this.studio();
    const prep = prepById(studio, input.prepId);
    if (prep.status !== "validated") throw new DataError("prep_not_validated", "Validez d'abord la marque, la taille et les mesures de la préparation.", 409);
    const photos = (input.photos ?? []).map((p) => generatorPhotoSchema.parse(p));
    const req = this.studioGate();
    const byId = new Map(photos.map((p) => [p.id, p]));
    const images = descriptionPhotoIds(prep).flatMap((id) => (byId.get(id) ? [byId.get(id)!.url] : []));
    const warnings: string[] = [];
    if (images.length === 0 && prep.photos.some((p) => p.role !== "label" && p.role !== "tape")) warnings.push("Photos de l'article non renvoyées : la description est rédigée à partir des champs validés seulement.");
    const f = prep.fields;
    const facts = prepFacts(prep, input.hints?.notes, studio.seen?.[prep.prepId]);
    const fallback = (): ListingGenerationOutput => ({ title: [f.brand.value, "Article", f.size.value].filter(Boolean).join(" ") || "Article", description: "Article d'occasion. Envoi soigné sous 48 h.", brand: f.brand.value, category: prep.category ?? "other", size: f.size.value, condition: "good", colors: [], material: f.material.value, hashtags: [], confidence: 0.2 });
    const res = await this.ai.generateListing(this.s.org.id, { images: images.map((u) => u.slice(u.indexOf(",") + 1)), fileNames: [], hints: { brand: f.brand.value ?? undefined, size: f.size.value ?? undefined, notes: facts || undefined } }, { fallback });
    const adjusted = adjustToPrep(res.data, prep);
    req.status = "succeeded";
    req.validated = true;
    req.promptTokens = res.usage.promptTokens;
    req.outputTokens = res.usage.outputTokens;
    req.latencyMs = res.latencyMs;
    req.finishedAt = this.now();
    this.usage("ai.request", { requestId: req.id, kind: "listing_generation" });
    this.usage("studio.listing", { requestId: req.id, prepId: prep.prepId });
    studio.preps = studio.preps.map((p) => (p.prepId === prep.prepId ? { ...p, listingGeneratedAt: this.now() } : p));
    this.persist();
    const purchase = input.hints?.purchasePriceCents ?? null;
    const draft = this.priceDraft(adjusted.data, { source: res.source, provider: res.provider, model: res.model, latencyMs: res.latencyMs, warnings: [...res.warnings, ...warnings, ...adjusted.warnings], purchasePriceCents: purchase, simulated: true });
    const extra = { prepId: prep.prepId, fields: prep.fields, measurements: prep.measurements };
    const features = { title: adjusted.data.title, brand: adjusted.data.brand, category: adjusted.data.category, size: adjusted.data.size, material: adjusted.data.material, color: adjusted.data.colors[0] ?? null, condition: adjusted.data.condition, photoCount: prep.photos.length };
    const pricing = await explainDemoEstimate(features, demoEstimate(features, this.pricingPool()));
    if (pricing.method === "none" || !pricing.strategies) return { ...draft, pricing, ...extra };
    const floor = purchase && purchase > 0 ? suggestFloorPrice({ purchasePriceCents: purchase, purchaseFeesCents: 0 }, this.margin()) : 100;
    const lift = (c: number) => Math.max(floor, c);
    const st = pricing.strategies;
    const draftWarnings = draft.warnings.filter((w) => !w.startsWith("Peu de ventes comparables"));
    if (st.fast < floor || st.standard < floor) draftWarnings.push(`Prix relevé au plancher (${formatEurosFr(floor)} : prix d'achat et marge minimale).`);
    if (pricing.confidenceLevel === "low") draftWarnings.push("Peu de ventes comparables : le prix conseillé est une estimation prudente, ajustez-le.");
    draftWarnings.push("Le modèle de prix repose sur des données de démonstration.");
    return { ...draft, suggestedPriceCents: lift(st.standard), priceLowCents: lift(st.fast), priceHighCents: lift(st.max), priceMethod: PRICE_METHOD_LABELS[pricing.method], comparableCount: pricing.comparableCount, warnings: draftWarnings, pricing, ...extra };
  }

  // ---------- Studio façon Kavis : préparer avant de générer ----------
  /** État Studio de la démonstration, créé au premier accès (base des références d'exemple). */
  private studio(): DemoStudioState {
    const st = this.s as DemoStudioHolder;
    if (!st.studio || st.studio.version !== 1) {
      st.studio = seedDemoStudio();
      this.storage.save(st);
    }
    return st.studio;
  }
  /** Photos « envoyées au stockage » pendant cette visite (jamais persistées : seulement leur clé l'est). */
  private readonly studioUploads = new Map<string, string>();

  async prepareStudio(input: StudioPrepareRequest, opts: StudioPrepareOptions = {}): Promise<StudioPrepResultView> {
    const st = this.s;
    const studio = this.studio();
    // Photos contrôlées AVANT les quotas et la requête IA (comme le serveur) : une photo trop grande ne laisse aucune trace.
    checkPrepareInput(input, this.studioUploads);
    const req = this.studioGate();
    try {
      const out = await demoPrepare({ ai: this.ai, orgId: st.org.id, input, contents: opts.simulator?.photos, uploads: this.studioUploads, references: studio.references, now: this.now(), newId });
      storePreps(studio, out.views, out.seen);
      req.status = "succeeded";
      req.validated = true;
      req.promptTokens = out.usage.promptTokens;
      req.outputTokens = out.usage.outputTokens;
      req.latencyMs = out.usage.latencyMs;
      req.finishedAt = this.now();
      // Une préparation = une requête IA ; aucune annonce Studio n'est comptée à cette étape.
      this.usage("ai.request", { requestId: req.id, kind: "studio_prep", calls: out.usage.calls, articles: out.views.length });
      this.audit("studio.prepared", "studio_prep", out.result.batchId, { articles: out.views.length, photos: out.result.photos.length });
      this.persist();
      return out.result;
    } catch (err) {
      req.status = err instanceof DataError && err.code === "photo_rejected" ? "rejected" : "failed";
      req.error = err instanceof Error ? err.message.slice(0, 500) : "erreur";
      req.finishedAt = this.now();
      this.persist();
      throw err;
    }
  }
  async getStudioPrep(prepId: string): Promise<StudioPrepView> {
    return prepById(this.studio(), prepId);
  }
  async validateStudioPrep(prepId: string, answers: StudioPrepAnswersInput): Promise<ValidatePrepResultView> {
    // Générateur : « studio.generate » (contributeur photos compris), comme le prévoit la matrice des rôles.
    if (!can(this.session().role, "studio.generate")) throw new DataError("forbidden", "Votre rôle ne permet pas de valider une préparation.", 403);
    const out = demoValidate(this.studio(), prepId, answers, this.now());
    this.audit("studio.prep_validated", "studio_prep", prepId, { shared: out.shared.done });
    if (out.shared.done) this.audit("studio.measurements_shared", "studio_prep", prepId, { brand: out.prep.fields.brand.value, reference: out.prep.fields.reference.value });
    this.persist();
    return out;
  }

  // ---------- photos portées : aucun fournisseur choisi, file de nuit ----------
  /** Demandes dont la nuit est venue : sans fournisseur (« noop »), refusées proprement, place de quota rendue. */
  private settleWornPhotos(): DemoStudioState {
    const studio = this.studio();
    const now = this.clock();
    if (!inNightWindow(now, WORN_NIGHT_DEFAULT)) return studio;
    let changed = false;
    for (const job of studio.worn) {
      if (job.status !== "queued" || new Date(job.scheduledFor).getTime() > now.getTime()) continue;
      job.status = "refused";
      job.error = NO_WORN_PROVIDER;
      job.startedAt = this.now();
      job.finishedAt = this.now();
      if (job.usageEventId) this.s.usage = this.s.usage.filter((u) => u.id !== job.usageEventId);
      job.usageEventId = null;
      job.overageCents = 0;
      changed = true;
    }
    if (changed) this.persist();
    return studio;
  }
  private wornUsed(): number {
    const monthKey = this.now().slice(0, 7);
    return this.s.usage.filter((u) => u.kind === "studio.worn_photo" && u.createdAt.startsWith(monthKey)).reduce((sum, u) => sum + u.quantity, 0);
  }
  private wornView(job: DemoWornJob): WornPhotoView {
    const { usageEventId: _u, ...view } = job;
    return view;
  }
  /** Démonstration : dépassement désactivé (comme WORN_OVERAGE_ENABLED par défaut) et aucun fournisseur. */
  async wornPhotos(): Promise<WornPhotosView> {
    const studio = this.settleWornPhotos();
    const st = this.s;
    const quota = st.subscription.quotas.wornPhotosPerMonth;
    const next = nextNightWindow(this.clock(), WORN_NIGHT_DEFAULT.timezone, WORN_NIGHT_DEFAULT);
    const billable = st.subscription.cardOnFile && (st.subscription.status === "active" || st.subscription.status === "trialing") && !st.subscription.cancelAtPeriodEnd;
    return {
      jobs: studio.worn.map((j) => this.wornView(j)),
      status: {
        counter: buildUsageCounter(this.wornUsed(), quota),
        planQuota: quota,
        overage: { enabled: false, unitCents: WORN_OVERAGE_UNIT_CENTS, proposal: true, billable },
        window: { ...WORN_NIGHT_DEFAULT },
        nextWindow: { start: next.start.toISOString(), end: next.end.toISOString(), inWindow: next.inWindow },
        provider: { name: "noop", configured: false, message: NO_WORN_PROVIDER },
      },
    };
  }
  /** Démonstration : la photo reste dans cet onglet (jamais envoyée ni enregistrée) ; seule sa clé est gardée. */
  async uploadStudioPhoto(photo: GeneratorPhoto): Promise<StoredStudioPhoto> {
    const p = generatorPhotoSchema.parse(photo);
    const ext = p.url.startsWith("data:image/png") ? "png" : p.url.startsWith("data:image/webp") ? "webp" : "jpg";
    const key = `org/${this.s.org.id}/studio-photo/${newId()}.${ext}`;
    this.studioUploads.set(key, p.url);
    return { key, readUrl: p.url };
  }
  /** Démonstration : la photo n'a jamais quitté l'onglet ; sa clé est simplement oubliée. */
  async deleteStudioPhoto(key: string): Promise<{ deleted: true; key: string }> {
    if (!key.startsWith(`org/${this.s.org.id}/studio-photo/`)) throw new DataError("forbidden", "Cette photo n'appartient pas à votre espace.", 403);
    this.studioUploads.delete(key);
    return { deleted: true, key };
  }
  /** Démonstration : lots gardés dans cet onglet seulement (aucun stockage), photos en mémoire. */
  private studioDrops: StudioDrop[] = [];
  async learnStudioRules(): Promise<LearnedStudioRules> {
    // Démonstration : ce que donnerait un dressing de jeans pliés et de robes portées.
    return {
      rules: [
        { type: "jean", coverRole: "front", coverStyle: "folded", label: "Jean", examples: [], agreeing: 3 },
        { type: "robe", coverRole: "front", coverStyle: "worn", label: "Robe", examples: [], agreeing: 2 },
      ],
      analyzed: 5,
      skipped: 0,
    };
  }

  async listStudioDrops(): Promise<StudioDrop[]> {
    const now = this.now();
    this.studioDrops = this.studioDrops.filter((d) => d.expiresAt > now);
    return [...this.studioDrops];
  }
  async createStudioDrop(input: { title: string; note?: string | null; photos: GeneratorPhoto[] }): Promise<StudioDrop> {
    await this.delay(150);
    if (!can(this.session().role, "studio.generate")) throw new DataError("forbidden", "Votre rôle ne permet pas de déposer des photos.", 403);
    const parsed = studioDropCreate.safeParse({ title: input.title, note: input.note ?? null, keys: input.photos.map(() => `org/${this.s.org.id}/studio-photo/${newId()}.jpg`) });
    if (!parsed.success) throw new DataError("validation", parsed.error.issues[0]?.message ?? "Lot invalide.", 400);
    const keys: string[] = [];
    for (const p of input.photos) keys.push((await this.uploadStudioPhoto(p)).key);
    const created = new Date(this.now());
    const drop: StudioDrop = { id: newId(), orgId: this.s.org.id, title: parsed.data.title, note: parsed.data.note, photoKeys: keys, createdBy: this.s.user.id, createdByName: this.s.user.displayName, createdAt: created.toISOString(), expiresAt: new Date(created.getTime() + STUDIO_DROP_TTL_DAYS * 86_400_000).toISOString(), usedAt: null, usedBy: null };
    this.studioDrops.unshift(drop);
    return drop;
  }
  async openStudioDrop(id: string): Promise<StudioDrop> {
    const d = this.studioDrops.find((x) => x.id === id);
    if (!d) throw new DataError("not_found", "Lot de photos introuvable (déjà effacé ?).", 404);
    if (!d.usedAt) Object.assign(d, { usedAt: this.now(), usedBy: this.s.user.id });
    return { ...d };
  }
  async deleteStudioDrop(id: string): Promise<{ deleted: true; photosDeleted: number }> {
    const d = this.studioDrops.find((x) => x.id === id);
    if (!d) throw new DataError("not_found", "Lot de photos introuvable (déjà effacé ?).", 404);
    this.studioDrops = this.studioDrops.filter((x) => x.id !== id);
    for (const k of d.photoKeys) this.studioUploads.delete(k);
    return { deleted: true, photosDeleted: d.photoKeys.length };
  }
  async studioDropPhotoUrl(key: string): Promise<string> {
    const url = this.studioUploads.get(key);
    if (!url) throw new DataError("not_found", "Photo introuvable.", 404);
    return url;
  }
  async requestWornPhoto(input: WornPhotoRequestInput): Promise<WornPhotoView> {
    const st = this.s;
    if (!can(this.session().role, "ai.use")) throw new DataError("forbidden", "Votre rôle ne permet pas de demander une photo portée.", 403);
    // Même règle que le serveur : l'accord vaut pour le prix affiché, un autre prix n'est jamais accepté en silence.
    if (input.acceptOverage && input.acceptedUnitCents !== undefined && input.acceptedUnitCents !== WORN_OVERAGE_UNIT_CENTS) {
      throw new DataError("overage_price_changed", `Le prix du dépassement est de ${(WORN_OVERAGE_UNIT_CENTS / 100).toFixed(2).replace(".", ",")} € la photo : relisez-le et confirmez à nouveau.`, 409, { unitCents: WORN_OVERAGE_UNIT_CENTS, acceptedUnitCents: input.acceptedUnitCents });
    }
    const m = /^org\/([A-Za-z0-9_-]+)\/(item-photo|studio-photo)\/[A-Za-z0-9_-]+\.(jpg|png|webp)$/.exec(input.photoKey ?? "");
    if (!m) throw new DataError("validation", "Photo attendue : une clé de stockage d'une photo d'article ou de Studio (JPEG, PNG ou WebP).", 400);
    if (m[1] !== st.org.id) throw new DataError("forbidden", "Cette photo n'appartient pas à votre espace.", 403);
    const studio = this.settleWornPhotos();
    const quota = st.subscription.quotas.wornPhotosPerMonth;
    if (quota <= 0) throw new DataError("quota_exceeded", "Les photos portées ne sont pas incluses dans votre offre (Pro : 10 par mois, Agence : 30).", 402, { quota, used: 0, overageAvailable: false });
    const used = this.wornUsed();
    // Dépassement désactivé dans la démonstration (réglage serveur faux par défaut) : refus au-delà du quota.
    if (used >= quota) throw new DataError("quota_exceeded", `Quota de photos portées du mois atteint (${quota}).`, 402, { quota, used, overageAvailable: false });
    const pose: WornPose = input.pose ?? "front";
    const now = this.now();
    const usageId = newId();
    st.usage.unshift({ id: usageId, orgId: st.org.id, kind: "studio.worn_photo", quantity: 1, meta: { pose }, createdAt: now });
    const scheduledFor = nextNightWindow(this.clock(), WORN_NIGHT_DEFAULT.timezone, WORN_NIGHT_DEFAULT).start.toISOString();
    const job: DemoWornJob = { id: newId(), orgId: st.org.id, itemId: input.itemId ?? null, photoKey: input.photoKey, status: "queued", provider: "noop", resultKey: null, error: null, scheduledFor, createdAt: now, pose, startedAt: null, finishedAt: null, overageCents: 0, overageAcceptedAt: null, billed: false, usageEventId: usageId };
    studio.worn.unshift(job);
    if (studio.worn.length > 100) studio.worn.length = 100;
    this.audit("studio.worn_photo_requested", "worn_photo", job.id, { pose, scheduledFor, provider: "noop", overageCents: 0 });
    this.persist();
    return this.wornView(job);
  }
  async cancelWornPhoto(id: string): Promise<{ cancelled: true; id: string }> {
    const studio = this.settleWornPhotos();
    const job = studio.worn.find((j) => j.id === id);
    if (!job) throw new DataError("not_found", "Demande introuvable.", 404);
    if (job.status !== "queued") throw new DataError("conflict", "Cette demande a déjà été traitée ou est en cours : elle ne peut plus être annulée.", 409);
    studio.worn = studio.worn.filter((j) => j.id !== id);
    if (job.usageEventId) this.s.usage = this.s.usage.filter((u) => u.id !== job.usageEventId);
    this.audit("studio.worn_photo_cancelled", "worn_photo", id, {});
    this.persist();
    return { cancelled: true, id };
  }

  /** Comparables de l'estimation des prix (ventes de la démonstration et marché simulé, sans vendeur). */
  private pricingPool() {
    return demoPricingPool(this.s.orders, this.s.items, this.market());
  }
  /** Prix conseillé : ventes comparables (jamais inventé par l'IA). */
  private priceDraft(data: ListingGenerationOutput, meta: { source: "ai" | "fallback"; provider: string; model: string; latencyMs: number; warnings: string[]; purchasePriceCents: number | null; simulated: boolean }): ListingDraft {
    const pricing = priceListingDraft(data, this.comparables(), meta.purchasePriceCents);
    const warnings = [...meta.warnings, ...(pricing.lowConfidence ? ["Peu de ventes comparables : le prix conseillé est une estimation prudente, ajustez-le."] : [])];
    const { lowConfidence: _low, ...price } = pricing;
    return { ...data, ...price, source: meta.source, provider: meta.provider, model: meta.model, latencyMs: meta.latencyMs, simulated: meta.simulated, warnings };
  }

  // ---------- dressing intelligent ----------
  private dressing(query: DressingQuery = {}) {
    const base = this.s.org.settings.dressing.republishAfterDays;
    return buildDressing(this.s.items, this.comparables(), { now: this.clock(), rules: this.margin(), republishAfterDays: base, republishAfterDaysFor: (i) => republishAfterDaysFor(i, this.s.org.settings.stockAutopilot, base) }, query);
  }
  async getDressing(query: DressingQuery): Promise<DressingData> {
    return this.dressing(query);
  }
  async republishItem(id: string, variantId: string): Promise<InventoryItem> {
    const item = this.itemById(id);
    if (item.status !== "listed" && item.status !== "reserved") throw new DataError("validation", "Seule une annonce en ligne peut être republiée.", 400);
    const plan = republicationPlan(item, { now: this.clock(), republishAfterDays: this.s.org.settings.dressing.republishAfterDays });
    const variant = plan.variants.find((v) => v.id === variantId);
    if (!variant) throw new DataError("not_found", "Variante inconnue", 404);
    const patch = applyVariant(item, variant);
    const record = recordRepublication(item, variant.id, "manual", this.now(), newId());
    const after = await this.updateItem(id, { ...patch, ...record });
    this.logEvent(id, "updated", {}, `Republication — variante ${variant.index} « ${variant.name} »`);
    this.audit("item.republished", "inventory_item", id, { variantId });
    this.persist();
    return after;
  }

  // ---------- gestion de stock intelligente ----------
  private stockInput(): DemoStockInput {
    const st = this.s as DemoStockHolder;
    return {
      settings: withoutPriceDrops(st.org.settings.stockAutopilot), scope: st.org.settings.automation.scopes.stock, republishAfterDays: st.org.settings.dressing.republishAfterDays, timezone: st.org.settings.timezone,
      items: st.items, orders: st.orders, connections: st.connections, events: st.stockEvents ?? [], now: this.clock(),
    };
  }
  async getStockAutopilot(): Promise<StockAutopilotOverview> {
    return demoStockOverview(this.stockInput());
  }
  async updateStockAutopilot(input: StockAutopilotUpdate): Promise<StockAutopilotOverview> {
    if (!can(this.session().role, "automations.write")) throw new DataError("forbidden", "Action réservée au titulaire et aux administrateurs.", 403);
    const parsed = stockAutopilotUpdate.safeParse(input);
    if (!parsed.success) throw new DataError("validation", parsed.error.issues[0]?.message ?? "Réglages invalides", 400);
    const st = this.s as DemoStockHolder;
    const wasOn = st.org.settings.stockAutopilot.enabled;
    st.org = { ...st.org, settings: { ...st.org.settings, stockAutopilot: withoutPriceDrops(parsed.data.settings), dressing: { ...st.org.settings.dressing, ...(parsed.data.republishAfterDays ? { republishAfterDays: parsed.data.republishAfterDays } : {}) } }, updatedAt: this.now() };
    const title = wasOn !== parsed.data.settings.enabled ? (parsed.data.settings.enabled ? "Gestion de stock intelligente activée" : "Gestion de stock intelligente coupée") : "Réglages modifiés";
    const now = this.now();
    st.stockEvents = [{ id: newId(), orgId: st.org.id, itemId: null, kind: "settings", status: "done", title, reason: "", fromCents: null, toCents: null, scheduledFor: null, executedAt: now, jobId: null, dedupeKey: null, detail: {}, createdAt: now, updatedAt: now }, ...(st.stockEvents ?? [])];
    st.stockEvents = demoRunStock({ ...this.stockInput(), orgId: st.org.id, trigger: "settings" }).events;
    this.audit("stock_autopilot.updated", "organization", st.org.id, { enabled: parsed.data.settings.enabled });
    this.persist();
    return demoStockOverview(this.stockInput());
  }
  async stockJournal(query: StockEventQuery): Promise<Page<StockEvent>> {
    return demoStockJournal((this.s as DemoStockHolder).stockEvents ?? [], query);
  }
  async runStockAutopilot(): Promise<StockRunSummary> {
    if (!can(this.session().role, "automations.write")) throw new DataError("forbidden", "Action réservée au titulaire et aux administrateurs.", 403);
    const st = this.s as DemoStockHolder;
    const r = demoRunStock({ ...this.stockInput(), orgId: st.org.id, trigger: "manual" });
    st.stockEvents = r.events;
    this.persist();
    return r.summary;
  }

  // ---------- analyse des revendeurs ----------
  async getMarketInsights(query: MarketQuery): Promise<MarketData> {
    let obs = this.market();
    if (query.category) obs = obs.filter((o) => o.category === query.category);
    const windowDays = [7, 30, 90].includes(query.windowDays ?? 30) ? (query.windowDays ?? 30) : 30;
    return { ...analyzeMarket(obs, this.clock(), windowDays), source: "demo_simulator", observedCount: obs.length, generatedAt: this.now() };
  }

  // ---------- Selio Track (Pro et Agence) : simulateur, statistiques seulement ----------
  /**
   * État Track de la démonstration, créé au premier accès : deux filtres suivis, un scan de niche
   * (voir ./track.ts). Enregistré sans réveiller l'interface, comme Radar.
   */
  private track(): DemoTrackState {
    const st = this.s as DemoTrackHolder;
    if (!st.track || st.track.version !== 1) {
      st.track = seedDemoTrack(st.org.id, this.market(), st.items, this.clock());
      this.storage.save(st);
    }
    return st.track;
  }
  /** Mêmes refus que le serveur : Track est compris à partir de Pro (402). */
  private requireTrack(): void {
    if (this.s.subscription.quotas.trackFiltersFollowed <= 0) throw new DataError("track_unavailable", TRACK_UNAVAILABLE_MESSAGE, 402);
  }
  private requireTrackWrite(): void {
    this.requireTrack();
    if (!can(this.session().role, "radar.write")) throw new DataError("forbidden", "Votre rôle ne permet pas de modifier Track.", 403);
  }
  private monthCount(kind: UsageEvent["kind"]): number {
    const monthKey = this.now().slice(0, 7);
    return this.s.usage.filter((u) => u.kind === kind && u.createdAt.startsWith(monthKey)).reduce((n, u) => n + u.quantity, 0);
  }
  private trackFilterById(id: string): TrackFilter {
    const f = this.track().filters.find((x) => x.id === id);
    if (!f) throw new DataError("not_found", "Filtre Track introuvable.", 404);
    return f;
  }
  async trackFilters(): Promise<TrackFilter[]> {
    this.requireTrack();
    return this.track().filters.map((f) => withReadTimes(f, this.clock()));
  }
  async createTrackFilter(input: TrackFilterCreate): Promise<TrackFilter> {
    this.requireTrackWrite();
    const parsed = trackFilterCreateSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", parsed.error.issues[0]?.message ?? "Filtre invalide", 400, parsed.error.flatten());
    const track = this.track();
    const quota = this.s.subscription.quotas.trackFiltersFollowed;
    if (track.filters.length >= quota) throw new DataError("quota_exceeded", `Quota de filtres suivis atteint (${quota}) : retirez un filtre pour en suivre un autre.`, 402);
    const fingerprint = demoFingerprint(parsed.data.criteria);
    if (track.filters.some((f) => f.fingerprint === fingerprint)) throw new DataError("conflict", "Un filtre avec les mêmes critères est déjà suivi.", 409);
    const now = this.now();
    const created: TrackFilter = { id: newId(), orgId: this.s.org.id, name: parsed.data.name, criteria: completeCriteria(parsed.data.criteria), fingerprint, enabled: parsed.data.enabled, alertRules: DEFAULT_ALERT_RULES, lastReadAt: null, nextReadAt: null, createdAt: now, updatedAt: now };
    track.filters.push(created);
    this.audit("track.filter_created", "track_filter", created.id, {});
    this.persist();
    return withReadTimes(created, this.clock());
  }
  async updateTrackFilter(id: string, input: TrackFilterUpdate): Promise<TrackFilter> {
    this.requireTrackWrite();
    const parsed = trackFilterUpdateSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", parsed.error.issues[0]?.message ?? "Filtre invalide", 400, parsed.error.flatten());
    const f = this.trackFilterById(id);
    if (parsed.data.criteria !== undefined) {
      const fingerprint = demoFingerprint(parsed.data.criteria);
      if (fingerprint !== f.fingerprint && this.track().filters.some((x) => x.fingerprint === fingerprint)) throw new DataError("conflict", "Un filtre avec les mêmes critères est déjà suivi.", 409);
      f.criteria = completeCriteria(parsed.data.criteria);
      f.fingerprint = fingerprint;
    }
    if (parsed.data.name !== undefined) f.name = parsed.data.name;
    if (parsed.data.enabled !== undefined) f.enabled = parsed.data.enabled;
    f.updatedAt = this.now();
    this.audit("track.filter_updated", "track_filter", id, { fields: Object.keys(parsed.data) });
    this.persist();
    return withReadTimes(f, this.clock());
  }
  async deleteTrackFilter(id: string): Promise<void> {
    this.requireTrackWrite();
    this.trackFilterById(id);
    const track = this.track();
    track.filters = track.filters.filter((f) => f.id !== id);
    this.audit("track.filter_deleted", "track_filter", id, {});
    this.persist();
  }
  async trackTrends(filterId: string, days?: number): Promise<TrackTrendsView> {
    this.requireTrack();
    return demoTrends(this.trackFilterById(filterId), days, this.s.subscription.quotas.trackHistoryMonths, this.clock());
  }
  async trackScans(): Promise<TrackScan[]> {
    this.requireTrack();
    return [...this.track().scans].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async runNicheScan(input: TrackScanInput): Promise<TrackScan> {
    this.requireTrackWrite();
    const parsed = trackScanInputSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", parsed.error.issues[0]?.message ?? "Niche invalide", 400, parsed.error.flatten());
    const quota = this.s.subscription.quotas.trackScansPerMonth;
    if (this.monthCount("track.scan") >= quota) throw new DataError("quota_exceeded", `Quota de scans de niche du mois atteint (${quota}).`, 402);
    await this.delay(250);
    const scan = demoNicheScan(this.s.org.id, parsed.data, this.market(), this.s.items, this.clock());
    this.track().scans.unshift(scan);
    // « Données insuffisantes » : aucune note, rien n'est décompté (même règle que le serveur).
    if (scan.status === "ok") this.usage("track.scan", { scanId: scan.id, demo: true });
    this.persist();
    return scan;
  }
  async trackPhotoSearches(): Promise<TrackPhotoSearch[]> {
    this.requireTrack();
    return [...this.track().photoSearches].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  /**
   * Recherche par photo : la description est lue par le simulateur (modèle 1 simulé), puis estimée. LA PHOTO
   * N'EST PAS CONSERVÉE : seules la description et l'estimation sont enregistrées.
   */
  async trackPhotoSearch(input: TrackPhotoSearchInput): Promise<TrackPhotoSearch> {
    this.requireTrack();
    if (!can(this.session().role, "ai.use")) throw new DataError("forbidden", "Votre rôle ne permet pas d'utiliser l'IA.", 403);
    const parsed = trackPhotoSearchInputSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", parsed.error.issues[0]?.message ?? "Photo invalide", 400);
    const st = this.s;
    const quota = st.subscription.quotas.trackPhotoSearchesPerMonth;
    if (this.monthCount("track.photo_search") >= quota) throw new DataError("quota_exceeded", `Quota de recherches par photo du mois atteint (${quota}).`, 402);
    if (!st.org.settings.ai.enabled) throw new DataError("ai_unavailable", "L'assistant IA est désactivé dans les paramètres.", 409);
    const ai = this.aiMonth();
    if (ai.used >= ai.quota) throw new DataError("quota_exceeded", AI_BUSY_MESSAGE, 402);
    const image = parsed.data.photo.slice(parsed.data.photo.indexOf(",") + 1);
    const req: AiRequest = { id: newId(), orgId: st.org.id, kind: "listing_generation", provider: "mock", model: "selio-mock-v1", status: "running", conversationId: null, itemId: null, promptTokens: 0, outputTokens: 0, latencyMs: 0, validated: false, rejectionReason: null, error: null, createdAt: this.now(), finishedAt: null };
    st.aiRequests.unshift(req);
    const res = await new PhotoReader({ latencyMs: 300 }).generateStructured(buildPhotoDescriptionRequest({ images: [image], hints: parsed.data.hints }));
    const v = validatePhotoDescription(res.data);
    if (!v.ok) {
      req.status = "rejected";
      req.finishedAt = this.now();
      this.persist();
      throw new DataError("ai_invalid_output", "La description de la photo a été écartée : réessayez avec une autre photo.", 422);
    }
    const d = v.description;
    const features = { title: d.title, brand: d.brand, category: d.category, subcategory: d.subcategory, material: d.material, color: d.color, condition: d.condition };
    const estimate = await explainDemoEstimate(features, demoEstimate(features, this.pricingPool()));
    Object.assign(req, { status: "succeeded", validated: true, promptTokens: res.usage.promptTokens, outputTokens: res.usage.outputTokens, latencyMs: res.latencyMs, finishedAt: this.now() });
    this.usage("ai.request", { requestId: req.id, kind: "photo_description" });
    this.usage("track.photo_search", { requestId: req.id, method: estimate.method });
    const search: TrackPhotoSearch = { id: newId(), orgId: st.org.id, description: d, estimate, simulated: true, createdAt: this.now() };
    this.track().photoSearches.unshift(search);
    this.persist();
    return search;
  }
  async trackSalesFeed(): Promise<TrackSalesFeed> {
    this.requireTrack();
    if (this.s.subscription.plan !== "agence") throw new DataError("plan_required", TRACK_SALES_FEED_AGENCY_ONLY, 402);
    return demoSalesFeed(this.market(), this.clock());
  }
  /** Même forme que GET /api/track/usage : compteurs du mois, historique mensuel, source « simulateur ». */
  async trackUsage(): Promise<TrackUsageView> {
    const sub = await this.getSubscription();
    const base = buildTrackUsage(await this.getUsage(), sub, sub.quotas.trackFiltersFollowed > 0 ? this.track().filters.length : 0);
    if (!base.available) return base;
    const now = this.clock();
    const months = Math.max(1, Math.min(12, sub.quotas.trackHistoryMonths));
    const history = Array.from({ length: months }, (_, i) => {
      const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1 - i), 1)).toISOString().slice(0, 7);
      const n = (kind: UsageEvent["kind"]) => this.s.usage.filter((u) => u.kind === kind && u.createdAt.startsWith(month)).reduce((t, u) => t + u.quantity, 0);
      return { month, scans: n("track.scan"), photoSearches: n("track.photo_search") };
    });
    return { ...base, source: "demo", sourceLabel: TRACK_SOURCE_LABELS.demo, notices: [TRACK_LEGAL_NOTICE, TRACK_DEMO_NOTICE], history };
  }
  /** Alertes de tendance d'un filtre : réglage gardé dans la démo, alertes rejouées sur l'historique simulé. */
  async trackFilterAlerts(filterId: string): Promise<TrackFilterAlerts> {
    this.requireTrack();
    return demoFilterAlerts(this.trackFilterById(filterId), this.s.subscription.quotas.trackHistoryMonths, this.clock());
  }
  async updateTrackFilterAlerts(filterId: string, rules: TrackAlertRulesInput): Promise<TrackFilterAlerts> {
    this.requireTrackWrite();
    const parsed = trackAlertRulesSchema.safeParse(rules ?? {});
    if (!parsed.success) throw new DataError("validation", parsed.error.issues[0]?.message ?? "Réglage des alertes invalide", 400, parsed.error.flatten());
    const f = this.trackFilterById(filterId);
    f.alertRules = parsed.data;
    f.updatedAt = this.now();
    this.audit("track.filter_alerts_updated", "track_filter", filterId, { enabled: parsed.data.enabled });
    this.persist();
    return demoFilterAlerts(f, this.s.subscription.quotas.trackHistoryMonths, this.clock());
  }

  // ---------- Selio Track dans l'administration ----------
  /** Rôle d'opérateur de la session (« tech » par défaut pour un opérateur, tant que les rôles ne sont pas connus). */
  private trackOperatorCanControl(): boolean {
    const role = (this.session().user as { operatorRole?: string | null }).operatorRole;
    return role === undefined ? this.s.user.isOperator : role === "tech";
  }
  async adminTrack(): Promise<TrackAdminStatus> {
    if (!this.s.user.isOperator) throw new DataError("forbidden", "Accès réservé aux opérateurs Selio.", 403);
    const q = this.s.subscription.quotas;
    const month = new Date(Date.UTC(this.clock().getUTCFullYear(), this.clock().getUTCMonth(), 1)).toISOString();
    const n = (kind: UsageEvent["kind"]) => this.s.usage.filter((u) => u.kind === kind && u.createdAt >= month).reduce((t, u) => t + u.quantity, 0);
    return demoAdminTrack({
      state: this.track(), org: { id: this.s.org.id, name: this.s.org.name, plan: this.s.subscription.plan },
      quotas: { filters: q.trackFiltersFollowed, scans: q.trackScansPerMonth, photoSearches: q.trackPhotoSearchesPerMonth },
      month: { scans: n("track.scan"), photoSearches: n("track.photo_search") }, canControl: this.trackOperatorCanControl(), now: this.clock(),
    });
  }
  async adminPauseTrack(input: TrackManualPauseInput): Promise<TrackAdminStatus> {
    if (!this.s.user.isOperator) throw new DataError("forbidden", "Accès réservé aux opérateurs Selio.", 403);
    if (!this.trackOperatorCanControl()) throw new DataError("forbidden", "Mettre Track en pause ou le reprendre est réservé au rôle d'opérateur « tech ».", 403);
    const parsed = trackManualPauseInputSchema.safeParse(input ?? {});
    if (!parsed.success) throw new DataError("validation", parsed.error.issues[0]?.message ?? "Raison de la pause invalide", 400);
    const st = this.track();
    st.manualPause = { paused: true, since: st.manualPause?.paused ? st.manualPause.since : this.now(), by: this.s.user.id, reason: parsed.data.reason };
    this.audit("admin.track_paused", "track", "runtime", { reason: parsed.data.reason });
    this.persist();
    return this.adminTrack();
  }
  async adminResumeTrack(): Promise<TrackAdminStatus> {
    if (!this.s.user.isOperator) throw new DataError("forbidden", "Accès réservé aux opérateurs Selio.", 403);
    if (!this.trackOperatorCanControl()) throw new DataError("forbidden", "Mettre Track en pause ou le reprendre est réservé au rôle d'opérateur « tech ».", 403);
    const st = this.track();
    st.manualPause = { paused: false, since: null, by: null, reason: null };
    this.audit("admin.track_resumed", "track", "runtime", {});
    this.persist();
    return this.adminTrack();
  }

  // ---------- estimation des prix ----------
  /** Comparables et modèle de démonstration ; explication par mon IA perso (simulée) si demandée. */
  async estimatePrice(input: PriceEstimateInput): Promise<PriceEstimate> {
    const parsed = priceEstimateInputSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", parsed.error.issues[0]?.message ?? "Caractéristiques invalides", 400, parsed.error.flatten());
    const { explain, ...features } = parsed.data;
    const est = demoEstimate(features, this.pricingPool());
    if (!explain) return est;
    if (!can(this.session().role, "ai.use")) throw new DataError("forbidden", "Votre rôle ne permet pas d'utiliser l'IA.", 403);
    const ai = this.aiMonth();
    if (!this.s.org.settings.ai.enabled || ai.used >= ai.quota) return est;
    const out = await explainDemoEstimate(features, est);
    if (out.explanation) {
      this.s.aiRequests.unshift({ id: newId(), orgId: this.s.org.id, kind: "summary", provider: "mock", model: "selio-mock-v1", status: "succeeded", conversationId: null, itemId: null, promptTokens: 0, outputTokens: 0, latencyMs: 120, validated: true, rejectionReason: null, error: null, createdAt: this.now(), finishedAt: this.now() });
      this.usage("ai.request", { kind: "price_explanation" });
      this.persist();
    }
    return out;
  }
  /** Modèle « démo » : entraîné sur le simulateur, aucune erreur mesurée. */
  async pricingModelStatus(): Promise<PricingModelView> {
    const status = demoModelStatus(this.s.seededAt, this.market().length);
    return { ...status, loaded: status.version, references: { real: 0, demo: status.nReferences, minimum: PRICE_MODEL_MIN_REFERENCES } };
  }

  // ---------- connexions ----------
  // ---------- multi-canal et synchronisation du stock (D67) ----------
  private pendingSale: { source: "manual"; listingId?: string; connectionId?: string; channel?: SalesChannel } | null = null;
  async listItemListings(itemId: string): Promise<ItemListing[]> {
    this.itemById(itemId);
    return demoListings(this.s as DemoChannelsHolder).filter((l) => l.itemId === itemId);
  }
  async addItemListing(itemId: string, input: ItemListingCreate): Promise<ItemListing> {
    const item = this.itemById(itemId);
    const l = demoAddListing(this.s as DemoChannelsHolder, item, input, this.now());
    this.audit("listing.linked", "item_listing", l.id, { itemId, channel: l.channel });
    if (item.status === "in_stock") await this.updateItem(itemId, { status: "listed" });
    this.persist();
    return l;
  }
  async updateItemListing(id: string, input: ItemListingUpdate): Promise<ItemListing> {
    const l = demoUpdateListing(this.s as DemoChannelsHolder, id, input, (itemId) => this.itemById(itemId).status, this.now());
    this.audit("listing.updated", "item_listing", id, { status: l.status });
    this.persist();
    return l;
  }
  async deleteItemListing(id: string): Promise<void> {
    demoDeleteListing(this.s as DemoChannelsHolder, id);
    this.persist();
  }
  async markSoldOn(itemId: string, input: MarkSoldOnInput): Promise<MarkSoldOnResult> {
    const where = parseSoldOn(input);
    const before = this.itemById(itemId);
    const holder = this.s as DemoChannelsHolder;
    const count = (holder.stockEvents ?? []).length;
    if (before.status === "sold") {
      const ev = demoSyncAfterSale(holder, before, { source: "manual", ...where }, this.now());
      this.persist();
      return { item: before, sync: { event: ev ? { id: ev.id } : null, removals: ev?.removals ?? { cloud: 0, api: 0, manual: 0 }, doubleSale: false } };
    }
    this.pendingSale = { source: "manual", ...where };
    try {
      const item = await this.updateItem(itemId, { status: "sold" });
      const ev = (holder.stockEvents ?? []).length > count ? holder.stockEvents![0]! : null;
      return { item, sync: { event: ev ? { id: ev.id } : null, removals: ev?.removals ?? { cloud: 0, api: 0, manual: 0 }, doubleSale: false } };
    } finally {
      this.pendingSale = null;
    }
  }
  async getItemChannels(itemIds: string[]): Promise<ItemChannelsMap> {
    return demoItemChannels(this.s as DemoChannelsHolder, itemIds);
  }
  async getListingCounts(): Promise<ConnectionListingCount[]> {
    return demoListingCounts(this.s as DemoChannelsHolder);
  }
  async getStockSync(): Promise<StockSyncOverview> {
    return demoStockSync(this.s as DemoChannelsHolder);
  }
  async dispatchStockSync() {
    return { examined: 0, queuedCloud: 0, apiDone: 0, apiFailed: 0, manual: 0 };
  }
  async etsyAuthorize(): Promise<{ url: string }> {
    throw new DataError("connector_unavailable", "Démonstration : la liaison d'une boutique Etsy n'est possible qu'avec un vrai compte Selio.", 409);
  }
  async describeConnectors() {
    return describeConnectors();
  }
  async listConnections(): Promise<MarketplaceConnection[]> {
    return [...this.s.connections];
  }
  async createConnection(input: ConnectionCreate): Promise<MarketplaceConnection> {
    const parsed = connectionCreateSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", "Connexion invalide", 400, parsed.error.flatten());
    const quota = this.s.subscription.quotas.connections;
    // Simulateur et canaux manuels (Leboncoin, Vestiaire Collective, eBay) hors quota ; autres plateformes : comptes de vente seulement.
    if (!["vinted", "demo", "vinted_pro"].includes(parsed.data.provider) && parsed.data.usage && parsed.data.usage !== "sale") throw new DataError("validation", "Les comptes d'une autre plateforme que Vinted sont des comptes de vente.", 400);
    if (countsTowardQuota({ provider: parsed.data.provider }) && this.s.connections.filter(countsTowardQuota).length >= quota) throw new DataError("quota_exceeded", `Quota de comptes connectés atteint (${quota}).`, 402);
    // Hors quota, le simulateur reste unique.
    if (parsed.data.provider === "demo" && this.s.connections.some((c) => c.provider === "demo")) throw new DataError("conflict", "Le simulateur de démonstration est déjà ajouté.", 409);
    const desc = getConnector(parsed.data.provider).describe();
    const now = this.now();
    const c: MarketplaceConnection = { id: newId(), orgId: this.s.org.id, provider: parsed.data.provider, label: parsed.data.label, usage: parsed.data.usage ?? "sale", status: parsed.data.provider === "demo" ? "connected" : parsed.data.provider === "etsy" || parsed.data.provider === "vinted_pro" ? "not_configured" : "ready", capabilities: desc.capabilities, config: parsed.data.config ?? {}, hasSecret: Boolean(parsed.data.secret), lastSyncAt: null, lastTestAt: null, lastError: null, transport: desc.transport, createdAt: now, updatedAt: now };
    this.s.connections.push(c);
    this.audit("connection.created", "marketplace_connection", c.id, { provider: c.provider, usage: c.usage });
    this.persist();
    return c;
  }
  async updateConnection(id: string, input: ConnectionUpdate): Promise<MarketplaceConnection> {
    const parsed = connectionUpdateSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", "Modification du compte invalide", 400, parsed.error.flatten());
    const c = this.s.connections.find((x) => x.id === id);
    if (!c) throw new DataError("not_found", "Connexion introuvable", 404);
    const { label, usage, displayHandle } = parsed.data;
    const previousUsage = c.usage;
    if (label !== undefined) c.label = label;
    if (usage !== undefined) c.usage = usage;
    if (displayHandle !== undefined) c.config = { ...c.config, displayHandle };
    c.updatedAt = this.now();
    const changes = Object.fromEntries(Object.entries({ label, usage, displayHandle }).filter(([, v]) => v !== undefined));
    this.audit("connection.updated", "marketplace_connection", id, { ...changes, ...(usage !== undefined && usage !== previousUsage ? { previousUsage } : {}) });
    this.persist();
    return c;
  }
  /** Démonstration : aucun signal de Vinted, actions de la démo réussies. */
  async getAccountsHealth(): Promise<AccountHealthView[]> {
    return this.s.connections.filter((c) => c.provider === "vinted" && c.status !== "disconnected").map((c) => ({ connectionId: c.id, label: c.label, ...accountHealth({ pausedReason: null, signals: [], pacingFactor: 1, pacingUntil: null, actionsDone: 0, actionsFailed: 0 }) }));
  }
  async getConnectionStats(): Promise<AccountStats[]> {
    const st = this.s;
    return computeAccountStats(st.connections, { items: st.items, orders: st.orders, purchases: st.purchases, conversations: st.conversations }, this.clock());
  }
  async testConnection(id: string): Promise<ConnectionTestResult> {
    const c = this.s.connections.find((x) => x.id === id);
    if (!c) throw new DataError("not_found", "Connexion introuvable", 404);
    await this.delay(400);
    // Démonstration : un compte Vinted déjà relié est réputé avoir l'extension ouverte (résultat marqué simulé).
    const simulatedExtension = c.provider === "vinted" && c.status !== "disconnected" && typeof c.config.extensionLastSeenAt === "string";
    if (simulatedExtension) c.config = { ...c.config, extensionLastSeenAt: new Date(this.clock().getTime() - 60_000).toISOString() };
    const tested = await getConnector(c.provider).test({ orgId: this.s.org.id, connectionId: c.id, config: c.config, now: this.clock() });
    const res = simulatedExtension ? { ...tested, simulated: true } : tested;
    if (c.status !== "disconnected") c.status = res.status;
    c.lastTestAt = res.testedAt;
    c.lastError = res.ok ? null : res.message;
    c.capabilities = res.capabilities;
    c.updatedAt = this.now();
    this.audit("connection.tested", "marketplace_connection", id, { status: res.status });
    this.persist();
    return res;
  }
  async syncConnection(id: string) {
    const c = this.s.connections.find((x) => x.id === id);
    if (!c) throw new DataError("not_found", "Connexion introuvable", 404);
    if (c.status !== "connected" && c.status !== "degraded") throw new DataError("connector_unavailable", `La connexion est « ${c.status} » : synchronisation impossible.`, 409);
    const connector = getConnector(c.provider);
    if (!connector.readConversations) throw new DataError("connector_unavailable", "Ce connecteur ne permet pas la lecture des conversations côté serveur.", 409);
    await this.delay(600);
    const res = await connector.readConversations({ orgId: this.s.org.id, connectionId: c.id, config: c.config, now: this.clock() });
    if (!res.ok) { c.status = "degraded"; c.lastError = res.message; this.persist(); throw new DataError("connector_unavailable", res.message, 502); }
    let conversations = 0;
    for (const ext of res.data) {
      await this.simulateIncomingMessage(null, ext.messages[0]?.body);
      conversations++;
    }
    c.lastSyncAt = this.now();
    c.lastError = null;
    this.usage("connector.sync", { connectionId: id });
    this.persist();
    return { conversations, items: 0, orders: 0, simulated: res.simulated };
  }
  async disconnectConnection(id: string): Promise<MarketplaceConnection> {
    const c = this.s.connections.find((x) => x.id === id);
    if (!c) throw new DataError("not_found", "Connexion introuvable", 404);
    c.status = "disconnected";
    c.hasSecret = false;
    c.updatedAt = this.now();
    // Comme le serveur : le compte Cloud rattaché est arrêté et sa session effacée.
    this.stopCloudForConnection(id, "connection_disconnected");
    this.audit("connection.revoked", "marketplace_connection", id, {});
    this.persist();
    return c;
  }
  async deleteConnection(id: string): Promise<void> {
    this.stopCloudForConnection(id, "connection_deleted");
    const cloud = (this.s as DemoCloudHolder).cloud;
    if (cloud) {
      // La suppression de la connexion supprime le compte Cloud et son journal (cascade côté serveur).
      const removed = new Set(cloud.accounts.filter((a) => a.connectionId === id).map((a) => a.id));
      cloud.accounts = cloud.accounts.filter((a) => !removed.has(a.id));
      cloud.actions = cloud.actions.filter((a) => !(a.accountId && removed.has(a.accountId)) && a.connectionId !== id);
      cloud.logins = cloud.logins.filter((l) => !removed.has(l.accountId));
    }
    this.s.connections = this.s.connections.filter((c) => c.id !== id);
    this.audit("connection.deleted", "marketplace_connection", id, {});
    this.persist();
  }

  // ---------- jetons d'extension ----------
  async listExtensionTokens(): Promise<ExtensionToken[]> {
    return [...this.s.tokens];
  }
  async createExtensionToken(input: { label: string }): Promise<{ token: ExtensionToken; secret: string }> {
    const now = this.clock();
    const prefix = `slx_${newId().slice(0, 5)}`;
    const secret = `${prefix}.${newId().replace(/-/g, "")}${newId().replace(/-/g, "").slice(0, 8)}`;
    const token: ExtensionToken = { id: newId(), orgId: this.s.org.id, userId: this.s.user.id, label: input.label.trim() || "Extension", prefix, scopes: ["capture:items", "read:rules", "draft:messages", "sync:conversations"], expiresAt: new Date(now.getTime() + 90 * 86_400_000).toISOString(), lastUsedAt: null, revokedAt: null, createdAt: now.toISOString() };
    this.s.tokens.unshift(token);
    this.audit("token.created", "extension_token", token.id, { label: token.label });
    this.persist();
    return { token, secret };
  }
  /** En démonstration, l'extension ne se relie pas : aucun jeton n'est remis. */
  async issueExtensionPairingToken(): Promise<{ secret: string; tokenId: string; expiresAt: string }> {
    throw new DataError("demo_unavailable", "En démonstration, l'extension ne se relie pas : utilisez Selio en mode connecté.", 409);
  }
  async createMcpToken(input: { label: string }): Promise<{ token: ExtensionToken; secret: string }> {
    const now = this.clock();
    const prefix = `slx_${newId().slice(0, 5)}`;
    const secret = `${prefix}.${newId().replace(/-/g, "")}${newId().replace(/-/g, "").slice(0, 8)}`;
    const token: ExtensionToken = { id: newId(), orgId: this.s.org.id, userId: this.s.user.id, label: input.label.trim() || "Connecteur IA", prefix, scopes: ["mcp"], expiresAt: new Date(now.getTime() + 365 * 86_400_000).toISOString(), lastUsedAt: null, revokedAt: null, createdAt: now.toISOString() };
    this.s.tokens.unshift(token);
    this.audit("token.created", "mcp_token", token.id, { label: token.label });
    this.persist();
    return { token, secret };
  }
  async revokeExtensionToken(id: string): Promise<void> {
    const t = this.s.tokens.find((x) => x.id === id);
    if (!t) throw new DataError("not_found", "Jeton introuvable", 404);
    t.revokedAt = this.now();
    this.audit("token.revoked", "extension_token", id, {});
    this.persist();
  }

  // ---------- IA ----------
  async getAiStatus() {
    return this.ai.status();
  }
  async listAiRequests(): Promise<AiRequest[]> {
    return [...this.s.aiRequests];
  }
  /** Même calcul que le serveur ; le quota du mois suit le contrôle fait avant chaque requête simulée. */
  async getAiHealth(windowDays = 30): Promise<AiHealthData> {
    const st = this.s;
    const now = this.clock();
    const days = Math.min(90, Math.max(1, Math.round(windowDays)));
    const monthKey = this.now().slice(0, 7);
    const planLimit = st.subscription.quotas.aiRequestsPerMonth;
    const orgLimit = st.org.settings.ai.monthlyRequestQuota;
    return {
      ...summarizeAiRequests(st.aiRequests, { now, windowDays: days }),
      quota: { used: st.aiRequests.filter((r) => r.createdAt.startsWith(monthKey)).length, limit: effectiveAiQuota(planLimit, orgLimit), planLimit, orgLimit, monthStart: `${monthKey}-01T00:00:00.000Z` },
      limits: this.ai.limits,
    };
  }

  // ---------- abonnement ----------
  async getSubscription(): Promise<Subscription> {
    this.settleSubscription();
    return this.s.subscription;
  }
  /** Comme GET /api/org/plan : offre et quotas pour tout membre, sans donnée de paiement. */
  async getOrgPlan(): Promise<OrgPlan> {
    this.settleSubscription();
    const sub = this.s.subscription;
    return { plan: sub.plan, planLabel: PLAN_LABELS[sub.plan], status: sub.status, trial: sub.status === "trialing", quotas: sub.quotas };
  }
  private requireBillingManage(): void {
    if (!can(this.session().role, "billing.manage")) throw new DataError("forbidden", "Seul le propriétaire peut gérer l'abonnement.", 403);
  }
  private invoices(): Invoice[] {
    const st = this.s as DemoBillingState;
    st.invoices ??= [];
    return st.invoices;
  }
  /** Numéro séquentiel par année, comme la séquence SQL côté serveur : SEL-AAAA-000001. */
  private nextInvoiceNumber(issuedAt: Date): string {
    const year = issuedAt.getUTCFullYear();
    const prefix = `SEL-${year}-`;
    const last = this.invoices().filter((i) => i.number.startsWith(prefix)).reduce((m, i) => Math.max(m, Number(i.number.slice(prefix.length)) || 0), 0);
    return `${prefix}${String(last + 1).padStart(6, "0")}`;
  }
  /**
   * Ce que ferait le worker à l'échéance (`processSubscriptionRenewal`), appliqué à la lecture pour
   * que la démonstration vive avec l'horloge : fin d'essai sans carte → accès de base ; avec carte →
   * premier débit ; renouvellement simulé (facture) ; résiliation à l'échéance (données gardées 30 j).
   */
  private settleSubscription(): void {
    const now = this.clock();
    let changed = false;
    // Accès offert par l'équipe Selio (Selio Admin) : jamais débité ni rétrogradé avant sa fin ; ensuite, accès de base.
    const granted = this.s.subscription;
    if (granted.grantedUntil) {
      if (new Date(granted.grantedUntil) > now) return;
      this.s.subscription = { ...granted, plan: "free", quotas: quotasForPlan("free"), status: "canceled", grantedUntil: null, pendingPlan: null, cancelAtPeriodEnd: false, dataRetentionUntil: new Date(now.getTime() + DATA_RETENTION_DAYS_AFTER_END * 86_400_000).toISOString(), updatedAt: now.toISOString() };
      this.adminState().own.grantedBy = null;
      this.audit("billing.grant_ended", "subscription", granted.id, { reason: "granted_ended", previousPlan: granted.plan, grantedUntil: granted.grantedUntil, simulated: true });
      this.persist();
      return;
    }
    // Le jeu de données dit « carte enregistrée » sans fournisseur : c'est la carte fictive de la
    // démonstration, enregistrée chez Stripe (mode test), comme après un
    // vrai enregistrement. Un abonnement issu d'une inscription (cardOnFile=false) n'est pas touché.
    const seeded = this.s.subscription;
    if (seeded.cardOnFile && (seeded.provider !== "stripe" || !seeded.paymentMethodId)) {
      this.s.subscription = { ...seeded, provider: "stripe", testMode: true, stripeCustomerId: seeded.stripeCustomerId ?? DEMO_CUSTOMER_ID, paymentMethodId: seeded.paymentMethodId ?? DEMO_PAYMENT_METHOD_ID };
      changed = true;
    }
    for (let guard = 0; guard < 24; guard += 1) {
      const sub = this.s.subscription;
      if (!sub.currentPeriodEnd || new Date(sub.currentPeriodEnd) > now || !isRunning(sub)) break;
      if (sub.status === "trialing") {
        if (!sub.cardOnFile || !sub.paymentMethodId || sub.cancelAtPeriodEnd) {
          this.endDemoSubscription(sub.cancelAtPeriodEnd ? "cancelled" : "trial_ended", false);
        } else {
          this.completeDemoPayment(isPaid(sub.pendingPlan) ? sub.pendingPlan : "pro", sub.cycle, "renewal");
        }
      } else if (sub.provider !== "stripe") {
        break;
      } else if (sub.cancelAtPeriodEnd) {
        this.endDemoSubscription("cancelled", true);
      } else {
        const plan = isPaid(sub.pendingPlan) ? sub.pendingPlan : isPaid(sub.plan) ? sub.plan : null;
        if (!plan) break;
        this.completeDemoPayment(plan, sub.cycle, "renewal");
      }
      changed = true;
    }
    if (changed) this.persist();
  }
  private endDemoSubscription(reason: "trial_ended" | "cancelled", retainData: boolean): void {
    const now = this.clock();
    const sub = this.s.subscription;
    this.s.subscription = { ...sub, plan: "free", quotas: quotasForPlan("free"), status: "canceled", pendingPlan: null, chargeAttempts: 0, nextChargeAt: null, cancelAtPeriodEnd: false, dataRetentionUntil: retainData ? new Date(now.getTime() + DATA_RETENTION_DAYS_AFTER_END * 86_400_000).toISOString() : null, updatedAt: now.toISOString() };
    this.audit(reason === "trial_ended" ? "billing.trial_ended" : "billing.subscription_ended", "subscription", sub.id, { reason, previousPlan: sub.plan, cardOnFile: sub.cardOnFile, simulated: true });
  }
  /** Paiement simulé réussi : période ouverte (depuis l'échéance pour un renouvellement), facture émise, abonnement actif. */
  private completeDemoPayment(plan: PaidPlan, cycle: BillingCycle, kind: "checkout" | "renewal", orderId = `demo-order-${newId()}`): Invoice {
    const now = this.clock();
    const sub = this.s.subscription;
    const previousEnd = sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd) : null;
    const start = kind === "renewal" && previousEnd && previousEnd <= now ? previousEnd : now;
    const end = addCycle(start, cycle);
    // Offre commerciale appliquée : remise sur le prix du forfait, mois décomptés à l'échéance payée (comme le serveur).
    const discount = this.demoDiscount(plan, cycle, planPriceCents(plan, cycle));
    const amountCents = planPriceCents(plan, cycle) - (discount?.line.amountCents ?? 0);
    const invoice: Invoice = { id: newId(), orgId: this.s.org.id, number: this.nextInvoiceNumber(now), plan, cycle, amountCents, vatRate: DEFAULT_VAT_RATE, vatNotice: null, periodStart: start.toISOString(), periodEnd: end.toISOString(), orderId: amountCents > 0 ? orderId : null, issuedAt: now.toISOString(), createdAt: now.toISOString(), ...(discount ? { extraLines: [discount.line] } : {}) };
    const holder = this.s as DemoOfferHolder;
    if (discount && holder.offerRedemption) holder.offerRedemption = { ...holder.offerRedemption, monthsRemaining: holder.offerRedemption.monthsRemaining === null ? null : Math.max(0, holder.offerRedemption.monthsRemaining - offerMonthsPerInstallment(cycle)), updatedAt: now.toISOString() };
    this.invoices().unshift(invoice);
    this.s.subscription = { ...sub, plan, quotas: quotasForPlan(plan), status: "active", provider: "stripe", externalRef: null, currentPeriodEnd: end.toISOString(), cycle, pendingPlan: null, cardOnFile: true, stripeCustomerId: sub.stripeCustomerId ?? DEMO_CUSTOMER_ID, paymentMethodId: sub.paymentMethodId ?? DEMO_PAYMENT_METHOD_ID, chargeAttempts: 0, nextChargeAt: null, lastChargeError: null, dataRetentionUntil: null, cancelAtPeriodEnd: false, testMode: true, updatedAt: now.toISOString() };
    this.audit("billing.payment_completed", "invoice", invoice.id, { plan, cycle, amountCents, orderId, kind, invoiceNumber: invoice.number, periodEnd: end.toISOString(), simulated: true });
    return invoice;
  }
  /**
   * Compteur IA du mois, même règle que le refus côté serveur (`repos.aiRequests.countSince` +
   * `effectiveAiQuota`) : toutes les requêtes de l'historique (échecs compris, questions d'aide
   * exclues) face au plus petit entre le quota du plan et le réglage de l'organisation
   * (`settings.ai.monthlyRequestQuota`, 500 par défaut). Le refus à la limite et « Mon
   * utilisation » lisent la même chose : jamais « 33 % » pendant que la 501e requête est refusée.
   */
  private aiMonth(): { used: number; quota: number } {
    const st = this.s;
    const monthKey = this.now().slice(0, 7);
    const used = st.aiRequests.filter((r) => r.kind !== "help_answer" && r.createdAt.startsWith(monthKey)).length;
    return { used, quota: effectiveAiQuota(st.subscription.quotas.aiRequestsPerMonth, st.org.settings.ai.monthlyRequestQuota) };
  }
  /**
   * Même calcul que le serveur (packages/core/src/services/billing.ts getUsage) : compteurs du mois
   * depuis le 1er (UTC), actions Cloud du jour, pourcentage plafonné et alerte à 80 %. Le compteur
   * IA suit la règle du refus (`aiMonth`), pas seulement les succès face au quota du plan.
   */
  async getUsage(): Promise<UsageSummary> {
    const now = this.clock();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const inMonth = this.s.usage.filter((u) => new Date(u.createdAt) >= from);
    const count = (k: UsageEvent["kind"]) => inMonth.filter((u) => u.kind === k).reduce((s, u) => s + u.quantity, 0);
    const cloudToday = inMonth.filter((u) => u.kind === "cloud.action" && new Date(u.createdAt) >= dayStart).reduce((s, u) => s + u.quantity, 0);
    const quotas = this.s.subscription.quotas;
    const ai = this.aiMonth();
    const aiRequests = ai.used;
    const itemsCount = this.s.items.filter((i) => i.status !== "archived").length;
    const connectionsCount = this.s.connections.filter(countsTowardQuota).length;
    const membersCount = this.s.memberships.length;
    const counters = { aiRequests: buildUsageCounter(aiRequests, ai.quota), items: buildUsageCounter(itemsCount, quotas.items), connections: buildUsageCounter(connectionsCount, quotas.connections), members: buildUsageCounter(membersCount, quotas.members) };
    const subsidiaries = subsidiaryUsage({ "studio.listing": count("studio.listing"), "studio.worn_photo": count("studio.worn_photo"), "track.scan": count("track.scan"), "track.photo_search": count("track.photo_search") }, quotas, cloudToday, quotas.trackFiltersFollowed > 0 ? this.track().filters.length : 0);
    return {
      period: { from: from.toISOString(), to: now.toISOString() },
      aiRequests,
      automationActions: count("automation.action"),
      connectorSyncs: count("connector.sync"),
      exports: count("export.csv"),
      extensionCaptures: count("extension.capture"),
      quotas,
      itemsCount,
      connectionsCount,
      membersCount,
      counters,
      ...subsidiaries,
      warning: usageWatchList(counters, subsidiaries).some((c) => c.warning),
    };
  }
  /** Démonstration : rien n'est masqué (les données sont fictives et signalées comme telles). */
  async getCapabilities(): Promise<ServerCapabilities> {
    return { demo: true, version: "démonstration", trackLive: true, cloud: true, radarLive: true, vision: true, pricingModel: true, payment: "stripe", paymentSandbox: true, email: false, referral: true };
  }
  /** Récapitulatif avant paiement (démonstration) : même calcul de prix et de remise que le paiement simulé. */
  async previewCheckout(plan: PaidPlan, opts: { cycle?: BillingCycle } = {}): Promise<CheckoutPreview> {
    this.requireBillingManage();
    if (!isPaid(plan)) throw new DataError("validation", "Plan invalide : choisissez Starter, Pro ou Agence.", 400);
    this.settleSubscription();
    const cycle: BillingCycle = opts.cycle === "yearly" ? "yearly" : "monthly";
    const sub = this.s.subscription;
    const priceCents = planPriceCents(plan, cycle);
    const discount = this.demoDiscount(plan, cycle, priceCents);
    const trial = trialRunning(sub, this.clock());
    return {
      plan, cycle, planLabel: PLAN_LABELS[plan], priceCents,
      discount: discount ? { label: discount.line.label, amountCents: discount.line.amountCents } : null,
      dueCents: Math.max(0, priceCents - (discount?.line.amountCents ?? 0)),
      trialEndsAt: trial ? sub.currentPeriodEnd : null,
      startsTrial: false,
      paymentMode: "stripe",
      noCardRequired: false,
      blockedReason: null,
    };
  }
  /**
   * Démonstration du paiement : aucun formulaire, succès immédiat. Pendant l'essai, la carte est
   * « enregistrée » (rien débité, l'offre retenue sera débitée à la fin) ; hors essai, le paiement
   * est simulé sur-le-champ (période ouverte, facture). Carte déjà enregistrée : changement d'offre.
   */
  async startCheckout(plan: PaidPlan, opts: { cycle?: BillingCycle } = {}): Promise<CheckoutOutcome> {
    await this.delay(300);
    this.requireBillingManage();
    if (!isPaid(plan)) throw new DataError("validation", "Plan invalide : choisissez Starter, Pro ou Agence.", 400);
    this.settleSubscription();
    const cycle: BillingCycle = opts.cycle === "yearly" ? "yearly" : "monthly";
    const now = this.clock();
    const sub = this.s.subscription;
    const amountCents = planPriceCents(plan, cycle);
    const trial = trialRunning(sub, now);
    if (sub.cardOnFile && sub.paymentMethodId && sub.provider === "stripe" && (sub.status === "active" || sub.status === "past_due" || trial)) {
      this.s.subscription = { ...sub, pendingPlan: sub.status === "active" && plan === sub.plan ? null : plan, cycle, updatedAt: this.now() };
      this.audit("billing.plan_change_requested", "subscription", sub.id, { from: sub.plan, to: plan, cycle, simulated: true });
      this.persist();
      return { orderToken: null, orderId: null, mode: "sandbox", amountCents, captureMode: null, simulated: true, message: trial ? `Offre ${PLAN_LABELS[plan]} retenue : elle sera débitée à la fin de l'essai avec la carte enregistrée.` : `Changement d'offre enregistré : ${PLAN_LABELS[plan]} s'appliquera au prochain renouvellement.` };
    }
    const orderId = `demo-order-${newId()}`;
    if (trial) {
      // Comme le serveur : carte enregistrée sans aucun montant (mode « setup » de Stripe).
      this.s.subscription = { ...sub, provider: "stripe", testMode: true, cardOnFile: true, stripeCustomerId: sub.stripeCustomerId ?? DEMO_CUSTOMER_ID, paymentMethodId: DEMO_PAYMENT_METHOD_ID, pendingPlan: plan, cycle, updatedAt: this.now() };
      this.audit("billing.checkout_simulated", "subscription", sub.id, { plan, cycle, captureMode: "manual", kind: "trial_authorisation", amountCents: CARD_VERIFICATION_AMOUNT_CENTS, planAmountCents: amountCents, orderId });
      this.persist();
      return { orderToken: null, orderId, mode: "sandbox", amountCents: CARD_VERIFICATION_AMOUNT_CENTS, captureMode: "manual", simulated: true, message: `Démonstration : carte enregistrée pour l'offre ${PLAN_LABELS[plan]} (rien n'est débité ni réservé), rien n'est débité avant la fin de l'essai. En mode connecté, la page de paiement Stripe s'ouvrirait ici.` };
    }
    const invoice = this.completeDemoPayment(plan, cycle, "checkout", orderId);
    const paid = invoice.amountCents;
    const remise = invoice.extraLines?.find((l) => l.kind === "discount");
    this.audit("billing.checkout_simulated", "subscription", sub.id, { plan, cycle, captureMode: "automatic", kind: "checkout", amountCents: paid, planAmountCents: amountCents, orderId });
    this.persist();
    return { orderToken: null, orderId: paid > 0 ? orderId : null, mode: "sandbox", amountCents: paid, captureMode: paid > 0 ? "automatic" : null, simulated: true, message: `Démonstration : paiement de ${formatEurosFr(paid)} (${PLAN_LABELS[plan]}, ${CYCLE_LABELS[cycle]}${remise ? `, ${remise.label.toLowerCase()} de ${formatEurosFr(remise.amountCents)} comprise` : ""}) simulé, facture ${invoice.number} émise. En mode connecté, la page de paiement Stripe s'ouvrirait ici.` };
  }
  /**
   * Démonstration du changement de carte : aucun formulaire ; une nouvelle carte fictive remplace
   * l'ancienne (autorisation de vérification annulée aussitôt, rien n'est débité). En retard de
   * paiement, le débit serait retenté dans l'heure côté serveur : la démo le note.
   */
  async startCardUpdate(): Promise<CheckoutOutcome> {
    await this.delay(300);
    this.requireBillingManage();
    this.settleSubscription();
    const sub = this.s.subscription;
    if (!isRunning(sub)) throw new DataError("conflict", "Aucun abonnement en cours : choisissez une offre, le paiement enregistre la carte.", 409);
    const orderId = `demo-order-${newId()}`;
    const paymentMethodId = `pm_demo_${newId().slice(0, 8)}`;
    this.s.subscription = { ...sub, provider: "stripe", testMode: true, cardOnFile: true, stripeCustomerId: sub.stripeCustomerId ?? DEMO_CUSTOMER_ID, paymentMethodId, nextChargeAt: sub.status === "past_due" ? this.now() : sub.nextChargeAt, updatedAt: this.now() };
    this.audit("billing.card_saved", "subscription", sub.id, { kind: "card_update", orderId, amountCents: CARD_VERIFICATION_AMOUNT_CENTS, simulated: true });
    this.persist();
    return { orderToken: null, orderId, mode: "sandbox", amountCents: CARD_VERIFICATION_AMOUNT_CENTS, captureMode: "manual", simulated: true, message: `Démonstration : nouvelle carte enregistrée (rien n'est débité ni réservé).${sub.status === "past_due" ? " Le paiement en retard serait retenté dans l'heure." : ""} En mode connecté, la page de paiement Stripe s'ouvrirait ici.` };
  }
  async cancelSubscription(): Promise<Subscription> {
    await this.delay(200);
    this.requireBillingManage();
    this.settleSubscription();
    const sub = this.s.subscription;
    if (!isRunning(sub)) throw new DataError("conflict", "Aucun abonnement en cours à résilier.", 409);
    if (sub.cancelAtPeriodEnd) return sub;
    this.s.subscription = { ...sub, cancelAtPeriodEnd: true, updatedAt: this.now() };
    this.audit("billing.cancel_requested", "subscription", sub.id, { plan: sub.plan, periodEnd: sub.currentPeriodEnd });
    this.persist();
    return this.s.subscription;
  }
  async reactivateSubscription(): Promise<Subscription> {
    await this.delay(200);
    this.requireBillingManage();
    this.settleSubscription();
    const sub = this.s.subscription;
    if (!sub.cancelAtPeriodEnd) return sub;
    this.s.subscription = { ...sub, cancelAtPeriodEnd: false, updatedAt: this.now() };
    this.audit("billing.reactivated", "subscription", sub.id, { plan: sub.plan });
    this.persist();
    return this.s.subscription;
  }
  async changePlan(plan: PaidPlan): Promise<Subscription> {
    await this.delay(200);
    this.requireBillingManage();
    if (!isPaid(plan)) throw new DataError("validation", "Plan invalide : choisissez Starter, Pro ou Agence.", 400);
    this.settleSubscription();
    const sub = this.s.subscription;
    if (!isRunning(sub) || !sub.cardOnFile) throw new DataError("conflict", "Choisissez d'abord une offre et enregistrez une carte (paiement) avant de changer d'offre.", 409);
    const pendingPlan = sub.status === "active" && plan === sub.plan ? null : plan;
    this.s.subscription = { ...sub, pendingPlan, updatedAt: this.now() };
    this.audit("billing.plan_change_requested", "subscription", sub.id, { from: sub.plan, to: plan, pendingPlan });
    this.persist();
    return this.s.subscription;
  }
  async listInvoices(): Promise<Invoice[]> {
    this.requireBillingManage();
    this.settleSubscription();
    return [...this.invoices()].sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
  }
  async getInvoice(id: string): Promise<InvoiceView> {
    this.requireBillingManage();
    this.settleSubscription();
    const invoice = this.invoices().find((i) => i.id === id);
    if (!invoice) throw new DataError("not_found", "Facture introuvable.", 404);
    return {
      invoice,
      issuer: { name: "Selio", vatNotice: invoice.vatNotice },
      customer: { orgName: this.s.org.name, email: this.s.user.email },
      // Remise d'une offre : ligne négative après l'abonnement (même rendu que le serveur, la somme reste le TTC).
      lines: [
        { label: `Abonnement Selio ${PLAN_LABELS[invoice.plan]} — ${CYCLE_LABELS[invoice.cycle]}`, periodLabel: invoicePeriodLabel(invoice.periodStart, invoice.periodEnd), amountCents: invoice.amountCents + (invoice.extraLines ?? []).filter((l) => l.kind === "discount").reduce((s, l) => s + l.amountCents, 0) },
        ...(invoice.extraLines ?? []).filter((l) => l.kind === "discount").map((l) => ({ kind: "discount" as const, label: l.label, periodLabel: invoicePeriodLabel(invoice.periodStart, invoice.periodEnd), amountCents: -l.amountCents, quantity: l.quantity, unitCents: l.unitCents })),
      ],
      totals: { ...invoiceAmounts(invoice.amountCents, invoice.vatRate), vatRate: invoice.vatRate },
      paymentProvider: invoice.orderId ? "stripe" : null,
    };
  }
  async listUsageEvents(limit = 50): Promise<UsageEvent[]> {
    return this.s.usage.slice(0, limit);
  }
  /** Aide en démonstration : réponse tirée de la FAQ par recherche locale, signalée (aucune IA). */
  async askHelp(question: string): Promise<HelpAnswer> {
    const parsed = helpAskInput.safeParse({ question });
    if (!parsed.success) throw new DataError("validation", parsed.error.issues[0]?.message ?? "Question invalide", 400);
    // Contenu de la FAQ chargé à la demande (il n'alourdit pas le premier chargement).
    const [{ answerFromHelp, toHelpSource }] = await Promise.all([import("@selio/domain/help"), this.delay(250)]);
    const faq = answerFromHelp(parsed.data.question);
    return { question: parsed.data.question, answer: faq.answer, found: faq.found, source: "faq", sources: faq.sources.map(toHelpSource), simulated: true, provider: null, model: null, fallbackReason: "Démonstration : réponse tirée de la FAQ par recherche locale, sans IA." };
  }

  /** Démonstration : la demande reste dans cette page (rien n'est envoyé), visible dans Selio Admin › Conseiller. */
  private demoAdvisorRequests: AdvisorRequest[] = [];
  /** Démonstration : 3 recherches par jour, réponse fictive signalée (aucun appel à internet). */
  private demoWebUsed = 0;
  async webSearchStatus(): Promise<{ enabled: boolean; remaining: number; limit: number }> {
    return { enabled: true, remaining: Math.max(0, 3 - this.demoWebUsed), limit: 3 };
  }
  async webSearch(question: string): Promise<WebSearchAnswer> {
    if (question.trim().length < 5) throw new DataError("validation", "Posez une question d'au moins cinq caractères.", 400);
    if (this.demoWebUsed >= 3) throw new DataError("quota_exceeded", "Vous avez utilisé vos 3 recherches sur internet du jour : de nouvelles demain.", 429);
    await this.delay(600);
    this.demoWebUsed++;
    return { answer: "Démonstration : en ligne, Selio cherche ici la réponse sur internet (tendances, marques, prix du moment) et cite ses sources. Rien n'a été recherché.", sources: [], remaining: 3 - this.demoWebUsed, limit: 3, simulated: true };
  }
  async requestAdvisor(input: AdvisorRequestInput): Promise<AdvisorRequestResult> {
    const parsed = advisorRequestInput.safeParse(input);
    if (!parsed.success) throw new DataError("validation", parsed.error.issues[0]?.message ?? "Demande invalide", 400);
    await this.delay(200);
    const r: AdvisorRequest = { id: newId(), orgId: this.s.org.id, orgName: this.s.org.name, userName: this.s.user.displayName, userEmail: this.s.user.email, message: parsed.data.message, page: parsed.data.page ?? null, notified: false, createdAt: this.now(), handledAt: null };
    this.demoAdvisorRequests.unshift(r);
    return { id: r.id, createdAt: r.createdAt, notified: false };
  }
  async adminListAdvisorRequests(opts: { open?: boolean } = {}): Promise<AdvisorRequest[]> {
    this.requireOffersOperator();
    return this.demoAdvisorRequests.filter((r) => !opts.open || !r.handledAt).map((r) => ({ ...r }));
  }
  async adminSetAdvisorHandled(id: string, handled: boolean): Promise<AdvisorRequest> {
    this.requireOffersOperator();
    const r = this.demoAdvisorRequests.find((x) => x.id === id);
    if (!r) throw new DataError("not_found", "Demande introuvable.", 404);
    r.handledAt = handled ? this.now() : null;
    return { ...r };
  }

  // ---------- Selio Admin › Tests réels : serveur de production seulement ----------
  async adminRealTestsClientAccounts(q: string): Promise<RealTestsOverview["accounts"]> {
    const all = [{ connectionId: "demo-client-1", label: "Laura (client)", orgId: "demo-client-org", orgName: "Boutique de Laura", usage: "sale" as const, ownOrg: false, client: true, cloud: null, extension: null }];
    return all.filter((a) => !q || a.orgName.toLowerCase().includes(q.toLowerCase()) || a.label.toLowerCase().includes(q.toLowerCase()));
  }

  async adminRealTestsOverview(): Promise<RealTestsOverview> {
    return { accounts: [], config: { heavyActions: false, trackLive: false, cloudEnabled: false, designatedOrgs: 0, maxMinutes: REAL_TESTS_MAX_MINUTES }, active: null, runs: [] };
  }
  async adminRealTestRun(): Promise<RealTestRunView> {
    throw new DataError("not_found", "Batterie de tests introuvable.", 404);
  }
  async adminLaunchRealTests(_input: RealTestsLaunchInput): Promise<RealTestRunView> {
    throw new DataError("demo", "Démonstration : les tests réels ne tournent que sur le serveur de production.", 400);
  }
  async adminCancelRealTests(): Promise<RealTestRunView> {
    throw new DataError("demo", "Démonstration : aucune batterie en cours.", 400);
  }

  // ---------- sécurité et données ----------
  async listAuditLogs(limit = 100): Promise<AuditLog[]> {
    // Actions internes de Selio Admin (qualification, note, accès offert, essai prolongé) : jamais montrées au client.
    return this.s.audit.filter((a) => !isInternalAdminAction(a.action)).slice(0, limit);
  }
  async changePassword(): Promise<void> {
    await this.delay(200);
    this.audit("auth.password_changed", null, null, { simulated: true });
    this.persist();
  }
  async exportAllData(): Promise<Blob> {
    const { passwordHint: _p, ...data } = this.s;
    this.usage("export.csv", { kind: "full_export" });
    this.audit("data.exported", null, null, {});
    this.persist();
    return new Blob([JSON.stringify({ exportedAt: this.now(), mode: "demo", ...data }, null, 2)], { type: "application/json" });
  }
  async deleteOrganization(confirmName: string): Promise<void> {
    if (confirmName !== this.s.org.name) throw new DataError("validation", "Le nom saisi ne correspond pas.", 400);
    this.storage.clear();
    this.state = null;
    for (const l of this.listeners) l();
  }
  async getServiceStatus(): Promise<ServiceStatus[]> {
    const ai = await this.ai.status();
    const at = this.now();
    return [
      { name: "Application web", ok: true, status: "ok", message: "Mode démonstration, données locales", latencyMs: 0, checkedAt: at },
      { name: "API", ok: true, status: "simulated", message: "Non utilisée en démonstration", latencyMs: null, checkedAt: at },
      { name: "Base de données", ok: true, status: "simulated", message: "Stockage local du navigateur", latencyMs: null, checkedAt: at },
      { name: "File de tâches", ok: true, status: "simulated", message: "Exécution immédiate simulée", latencyMs: null, checkedAt: at },
      { name: "Assistant IA", ok: ai.status === "mock", status: ai.status, message: ai.message, latencyMs: ai.latencyMs, checkedAt: at },
      { name: "Connecteur Vinted", ok: false, status: "experimental", message: "Non vérifié en réel : nécessite l'extension et une validation navigateur", latencyMs: null, checkedAt: at },
    ];
  }

  // ---------- administration ----------
  async getAdminOverview(): Promise<AdminOverview> {
    const st = this.s;
    this.requireOperatorCap("admin.health");
    const ai = await this.ai.status();
    const dayAgo = new Date(this.clock().getTime() - 86_400_000).toISOString();
    const recentAi = st.aiRequests.filter((r) => r.createdAt >= dayAgo);
    const services = await this.getServiceStatus();
    return {
      services,
      queues: [
        { name: "automation", waiting: st.jobs.filter((j) => j.status === "queued").length, active: st.jobs.filter((j) => j.status === "running").length, failed: st.jobs.filter((j) => j.status === "failed").length, completed: st.jobs.filter((j) => j.status === "succeeded").length, paused: st.automation.globalPaused },
        { name: "ai", waiting: ai.queue.pending, active: ai.queue.running, failed: st.aiRequests.filter((r) => r.status === "failed" || r.status === "rejected").length, completed: st.aiRequests.filter((r) => r.status === "succeeded").length, paused: ai.circuit.state === "open" },
        { name: "connector-sync", waiting: 0, active: 0, failed: 0, completed: st.usage.filter((u) => u.kind === "connector.sync").length, paused: false },
      ],
      connectors: ["demo", "vinted"].map((p) => ({ provider: p, connections: st.connections.filter((c) => c.provider === p).length, byStatus: st.connections.filter((c) => c.provider === p).reduce<Record<string, number>>((acc, c) => ({ ...acc, [c.status]: (acc[c.status] ?? 0) + 1 }), {}) })),
      ai: { status: ai, requests24h: recentAi.length, failures24h: recentAi.filter((r) => r.status !== "succeeded").length, tokens24h: recentAi.reduce((s, r) => s + r.promptTokens + r.outputTokens, 0), byOrg: [{ orgId: st.org.id, orgName: st.org.name, requests: recentAi.length }] },
      errors: [...st.jobs.filter((j) => j.error).map((j) => ({ at: j.updatedAt, source: `job ${j.kind}`, message: j.error!, orgId: st.org.id })), ...st.aiRequests.filter((r) => r.rejectionReason).map((r) => ({ at: r.createdAt, source: "ai.validation", message: r.rejectionReason!, orgId: st.org.id }))].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20),
      orgs: [{ id: st.org.id, name: st.org.name, plan: st.subscription.plan, members: st.memberships.length, items: st.items.length, createdAt: st.org.createdAt }],
      plans: PLANS.map((plan) => ({ plan, quotas: PLAN_QUOTAS[plan], orgCount: st.subscription.plan === plan ? 1 : 0 })),
    };
  }
  /**
   * Utilisation par client (vue administrateur). En démonstration : l'organisation de la démo,
   * calculée comme « Mon utilisation », suivie de trois organisations fictives (signalées « exemple »)
   * pour montrer une Starter proche de sa limite, une Pro bloquée et une Agence avec le Cloud inclus.
   */
  async getAdminUsage(): Promise<AdminUsageReport> {
    const st = this.s;
    this.requireOperatorCap("admin.usage.read");
    const mine = await this.getUsage();
    const now = this.clock();
    const sample = (id: string, name: string, plan: PaidPlan, status: string, createdDaysAgo: number, used: { ai: number; items: number; connections: number; members: number; month?: Record<string, number>; cloudToday?: number; trackFilters?: number }): AdminOrgUsage => {
      const q = quotasForPlan(plan);
      return adminOrgUsage({
        id, name, plan, status,
        createdAt: new Date(now.getTime() - createdDaysAgo * 86_400_000).toISOString(),
        counters: { aiRequests: buildUsageCounter(used.ai, q.aiRequestsPerMonth), items: buildUsageCounter(used.items, q.items), connections: buildUsageCounter(used.connections, q.connections), members: buildUsageCounter(used.members, q.members) },
        ...subsidiaryUsage(used.month ?? {}, q, used.cloudToday ?? 0, used.trackFilters ?? 0),
        automationActions: used.month?.["automation.action"] ?? 0,
      });
    };
    const orgs: AdminOrgUsage[] = [
      adminOrgUsage({ id: st.org.id, name: st.org.name, plan: st.subscription.plan, status: st.subscription.status, createdAt: st.org.createdAt, counters: mine.counters, studio: mine.studio, track: mine.track, cloud: mine.cloud, automationActions: mine.automationActions }),
      sample("org-exemple-starter", "Friperie du Cours (exemple)", "starter", "active", 64, { ai: 262, items: 410, connections: 1, members: 1, month: { "automation.action": 38 } }),
      sample("org-exemple-pro", "Atelier Lune (exemple)", "pro", "past_due", 120, { ai: 1500, items: 980, connections: 3, members: 2, month: { "studio.listing": 20, "studio.worn_photo": 4, "track.scan": 6, "track.photo_search": 11, "automation.action": 210 }, trackFilters: 5 }),
      sample("org-exemple-agence", "Dressing Nomade (exemple)", "agence", "active", 31, { ai: 2100, items: 6400, connections: 7, members: 4, month: { "studio.listing": 51, "studio.worn_photo": 12, "track.scan": 20, "track.photo_search": 40, "automation.action": 1290 }, cloudToday: 620, trackFilters: 12 }),
    ];
    return { period: mine.period, orgs: orgs.sort((a, b) => b.maxPercent - a.maxPercent || a.name.localeCompare(b.name, "fr")) };
  }
  async adminSetPlan(orgId: string, plan: Plan): Promise<void> {
    this.requireOperatorCap("admin.plans");
    if (orgId !== this.s.org.id) throw new DataError("not_found", "Organisation introuvable", 404);
    this.s.subscription = { ...this.s.subscription, plan, quotas: PLAN_QUOTAS[plan], updatedAt: this.now() };
    this.audit("admin.plan_changed", "organization", orgId, { plan });
    this.persist();
  }
  async adminListAudit(limit = 100): Promise<AuditLog[]> {
    this.requireOperatorCap("admin.audit");
    return this.s.audit.filter((a) => a.action.startsWith("admin.") || a.action.startsWith("auth.") || a.action.startsWith("token.") || a.action.startsWith("connection.")).slice(0, limit);
  }  /** Supervision de la démonstration : exemple fixe (aucune vérification réelle, aucune alerte envoyée). */
  async getHealthDetails(): Promise<HealthDetailsView> {
    this.requireOperatorCap("admin.supervision");
    return demoHealthDetails(this.clock());
  }

  // ---------- Selio Admin : croissance et comptes ----------
  /** Même matrice que le serveur (`operatorCan`) : refus 403 propre. */
  private requireOperatorCap(capability: OperatorCapability): void {
    const role = this.session().user.operatorRole ?? null;
    if (!role) throw new DataError("forbidden", "Accès réservé aux opérateurs Selio.", 403);
    if (!operatorCan(role, capability)) throw new DataError("forbidden", "Accès réservé à l'opérateur technique de Selio.", 403);
  }
  private adminState(): DemoAdminState {
    const st = this.s as DemoAdminHolder;
    st.admin ??= seedDemoAdmin(this.clock(), st.user.id);
    return st.admin;
  }
  /** Compte de la démonstration vu par l'admin : organisation, abonnement, membres et journal. */
  private ownAccountRecord(): DemoAccountRecord {
    this.settleSubscription();
    const st = this.s;
    const own = this.adminState().own;
    const sub = st.subscription;
    const me = this.session().user;
    return {
      id: st.org.id, name: st.org.name, slug: st.org.slug, createdAt: st.org.createdAt,
      qualification: own.qualification, qualificationNote: own.qualificationNote, qualifiedBy: own.qualifiedBy, qualifiedAt: own.qualifiedAt,
      plan: sub.plan, status: sub.status, provider: sub.provider, cycle: sub.cycle, currentPeriodEnd: sub.currentPeriodEnd, cardOnFile: sub.cardOnFile, cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      grantedUntil: sub.grantedUntil ?? null, grantedBy: sub.grantedUntil ? own.grantedBy : null,
      team: st.memberships.map((m) => {
        const u = st.users.find((x) => x.id === m.userId);
        return { userId: m.userId, email: u?.email ?? "—", displayName: u?.displayName ?? "—", role: m.role, operatorRole: m.userId === me.id ? me.operatorRole ?? null : u?.isOperator ? "tech" : null };
      }),
      history: st.audit.filter((a) => ADMIN_HISTORY_PREFIXES.some((p) => a.action.startsWith(p))).slice(0, 100).map((a) => ({ id: a.id, action: a.action, actorUserId: a.actorUserId, actorEmail: this.userEmail(a.actorUserId), meta: a.meta, createdAt: a.createdAt })),
    };
  }
  private userEmail(id: string | null): string | null {
    if (!id) return null;
    return this.s.users.find((u) => u.id === id)?.email ?? null;
  }
  private accountRecords(): DemoAccountRecord[] {
    return [this.ownAccountRecord(), ...this.adminState().accounts];
  }
  /** Applique une action de l'admin au compte (celui de la démo ou un exemple) et la journalise dans son historique. */
  private adminMutate(orgId: string, op: (r: DemoAccountRecord) => { action: string; meta: Record<string, unknown> }): AdminAccountDetail {
    this.requireOperatorCap("admin.accounts.manage");
    const st = this.s;
    const now = this.clock();
    if (orgId === st.org.id) {
      const rec = this.ownAccountRecord();
      const { action, meta } = op(rec);
      const own = this.adminState().own;
      Object.assign(own, { qualification: rec.qualification, qualificationNote: rec.qualificationNote, qualifiedBy: rec.qualifiedBy, qualifiedAt: rec.qualifiedAt, grantedBy: rec.grantedBy });
      const sub = st.subscription;
      if (rec.plan !== sub.plan || rec.status !== sub.status || rec.currentPeriodEnd !== sub.currentPeriodEnd || rec.grantedUntil !== (sub.grantedUntil ?? null)) {
        st.subscription = { ...sub, plan: rec.plan, quotas: quotasForPlan(rec.plan), status: rec.status, provider: rec.provider as Subscription["provider"], currentPeriodEnd: rec.currentPeriodEnd, grantedUntil: rec.grantedUntil, cancelAtPeriodEnd: false, pendingPlan: null, dataRetentionUntil: null, updatedAt: now.toISOString() };
      }
      this.audit(action, action.startsWith("admin.account_") ? "organization" : "subscription", orgId, meta);
    } else {
      const rec = this.adminState().accounts.find((a) => a.id === orgId);
      if (!rec) throw new DataError("not_found", "Compte introuvable.", 404);
      const { action, meta } = op(rec);
      rec.history.unshift({ id: newId(), action, actorUserId: st.user.id, actorEmail: st.user.email, meta, createdAt: now.toISOString() });
    }
    this.persist();
    return this.accountDetailOf(orgId);
  }
  private accountDetailOf(orgId: string): AdminAccountDetail {
    const rec = this.accountRecords().find((a) => a.id === orgId);
    if (!rec) throw new DataError("not_found", "Compte introuvable.", 404);
    return accountDetail(rec, (id) => this.userEmail(id) ?? (id ? this.adminState().accounts.flatMap((a) => a.team).find((m) => m.userId === id)?.email ?? null : null));
  }
  async getAdminGrowth(): Promise<AdminGrowth> {
    this.requireOperatorCap("admin.growth");
    return growthOf(this.accountRecords(), this.clock(), { pending: 1, qualified: 1, credited: 0, refused: 0 });
  }
  async adminListAccounts(query: AdminAccountsQuery = {}): Promise<AdminAccountRow[]> {
    this.requireOperatorCap("admin.accounts.read");
    return filterAccounts(this.accountRecords().map(accountRow), query).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async adminGetAccount(orgId: string): Promise<AdminAccountDetail> {
    this.requireOperatorCap("admin.accounts.read");
    return this.accountDetailOf(orgId);
  }
  async adminQualifyAccount(orgId: string, input: AdminQualificationInput): Promise<AdminAccountDetail> {
    await this.delay(120);
    return this.adminMutate(orgId, (r) => qualifyRecord(r, input, this.s.user.id, this.clock()));
  }
  async adminSetAccountNote(orgId: string, note: string): Promise<AdminAccountDetail> {
    await this.delay(120);
    return this.adminMutate(orgId, (r) => noteRecord(r, { note }, this.s.user.id, this.clock()));
  }
  async adminGrantAccess(orgId: string, input: AdminGrantInput): Promise<AdminAccountDetail> {
    await this.delay(120);
    return this.adminMutate(orgId, (r) => grantRecord(r, input, this.s.user.id, this.clock()));
  }
  async adminRevokeAccess(orgId: string): Promise<AdminAccountDetail> {
    await this.delay(120);
    return this.adminMutate(orgId, (r) => revokeRecord(r, this.clock()));
  }
  async adminExtendTrial(orgId: string, days: number): Promise<AdminAccountDetail> {
    await this.delay(120);
    return this.adminMutate(orgId, (r) => extendTrialRecord(r, days, this.clock()));
  }
  /** Démonstration : la personne d'un compte d'exemple rejoint l'organisation de la démo (aucun mot de passe). */
  async adminAddToMyOrg(orgId: string, input: AdminAddToMyOrgInput): Promise<AdminAccountDetail> {
    await this.delay(120);
    this.requireOperatorCap("admin.accounts.manage");
    const st = this.s;
    const rec = this.accountRecords().find((a) => a.id === orgId);
    if (!rec) throw new DataError("not_found", "Compte introuvable.", 404);
    const member = rec.team.find((m) => m.userId === input.userId);
    if (!member) throw new DataError("not_found", "Cette personne n'est pas membre de ce compte.", 404);
    if (st.memberships.some((m) => m.userId === input.userId)) throw new DataError("conflict", "Cette personne est déjà membre de votre organisation.", 409);
    if (st.memberships.length >= st.subscription.quotas.members) throw new DataError("quota_exceeded", `Quota de membres de votre offre atteint (${st.subscription.quotas.members}).`, 402);
    if (!st.users.some((u) => u.id === input.userId)) st.users.push({ id: input.userId, email: member.email, displayName: member.displayName, isOperator: false, createdAt: this.now() });
    const m: Membership = { id: newId(), orgId: st.org.id, userId: input.userId, role: input.role, createdAt: this.now() };
    st.memberships.push(m);
    this.audit("member.added_by_operator", "membership", m.id, { role: input.role, fromAccount: orgId });
    this.persist();
    return this.accountDetailOf(orgId);
  }
  /** Essai de rôle d'opérateur (démonstration) : Selio Admin vu en « business » ; null revient à « tech ». */
  async previewOperatorRole(role: OperatorRole | null): Promise<Session> {
    const st = this.s as DemoAdminHolder;
    if (!st.user.isOperator) throw new DataError("forbidden", "Accès réservé aux opérateurs Selio.", 403);
    st.operatorRolePreview = role === "tech" ? null : role;
    this.audit("demo.operator_role_preview", null, null, { role: st.operatorRolePreview });
    this.persist();
    return this.session();
  }


  // ---------- Selio Agent (aperçu) ----------
  async getWhiteLabel(): Promise<WhiteLabel | null> {
    return this.s.whiteLabel ?? null;
  }
  async saveWhiteLabel(input: WhiteLabelInput): Promise<WhiteLabel> {
    if (!can(this.session().role, "org.update")) throw new DataError("forbidden", "Seuls un administrateur ou le propriétaire peuvent modifier la marque blanche.", 403);
    const parsed = whiteLabelInputSchema.safeParse(input);
    if (!parsed.success) throw new DataError("validation", parsed.error.issues[0]?.message ?? "Marque blanche invalide", 400, parsed.error.flatten());
    const saved: WhiteLabel = { ...parsed.data, updatedAt: this.now() };
    this.s.whiteLabel = saved;
    this.audit("agency.white_label_updated", "organization", this.s.org.id, { name: saved.name, accent: saved.accent });
    this.persist();
    return saved;
  }

  // ---------- Selio Cloud (démonstration : rien ne touche Vinted) ----------
  private requireCan(action: Action, message: string): void {
    if (!can(this.session().role, action)) throw new DataError("forbidden", message, 403);
  }
  /** État Cloud, créé au premier accès ; une offre sans Cloud (accès de base, Starter) arrête les comptes. */
  private cloud(): DemoCloudState {
    const st = this.s as DemoCloudHolder;
    if (!st.cloud) {
      st.cloud = seedDemoCloud(st.org.id, st.connections, this.clock());
      this.storage.save(st);
    }
    this.settleCloudForPlan(st.cloud);
    return st.cloud;
  }
  /** Même règle que `cloudMaintenance` côté serveur : en accès de base ou Starter, comptes arrêtés et sessions effacées. */
  private settleCloudForPlan(cloud: DemoCloudState): void {
    const av = this.cloudAvailabilityNow();
    if (av.available || av.optional) return;
    let changed = false;
    for (const a of cloud.accounts) {
      if (a.status === "stopped" && !a.hasSession) continue;
      this.stopCloudAccountTx(a, "plan");
      changed = true;
    }
    if (changed) this.storage.save(this.s);
  }
  private cloudAvailabilityNow(): CloudAvailability {
    const sub = this.s.subscription;
    return cloudAvailabilityFor(sub.plan, sub.quotas);
  }
  private cloudAccountById(id: string): CloudAccount {
    const a = this.cloud().accounts.find((x) => x.id === id);
    if (!a) throw new DataError("not_found", "Compte Cloud introuvable", 404);
    return a;
  }
  private async cloudConsentView(): Promise<CloudConsentView> {
    const accepted = this.cloud().consent;
    const hash = await currentConsentHash();
    return { version: CLOUD_CONSENT_VERSION, text: CLOUD_CONSENT_TEXT, accepted, current: !!accepted && accepted.version === CLOUD_CONSENT_VERSION && accepted.textHash === hash };
  }
  private async requireCloudConsent(): Promise<void> {
    if (!(await this.cloudConsentView()).current) throw new DataError("consent_required", "Acceptez d'abord les conditions de Selio Cloud (écran d'accord).", 409, { version: CLOUD_CONSENT_VERSION });
  }
  private requireCloudAvailable(): CloudAvailability {
    const av = this.cloudAvailabilityNow();
    if (!av.available) throw new DataError("cloud_unavailable", av.reason, 402, { plan: av.plan, optional: av.optional });
    return av;
  }
  private updateCloudAccount(a: CloudAccount, patch: Partial<CloudAccount>): CloudAccount {
    Object.assign(a, patch, { updatedAt: this.now() });
    return a;
  }
  /** Arrêt : statut « arrêté », session effacée, fenêtres de connexion fermées. */
  private stopCloudAccountTx(a: CloudAccount, reason: string): void {
    const hadSession = a.hasSession;
    this.updateCloudAccount(a, { status: "stopped", pausedReason: null, pausedAt: null, hasSession: false, sessionSavedAt: null });
    for (const l of (this.s as DemoCloudHolder).cloud?.logins ?? []) if (l.accountId === a.id && l.status === "open") l.status = "cancelled";
    this.audit("cloud.account.stopped", "cloud_account", a.id, { reason, sessionDeleted: hadSession });
  }
  private stopCloudForConnection(connectionId: string, reason: string): void {
    const a = (this.s as DemoCloudHolder).cloud?.accounts.find((x) => x.connectionId === connectionId);
    if (a && !(a.status === "stopped" && !a.hasSession)) this.stopCloudAccountTx(a, reason);
  }
  private cloudDayStart(): Date {
    const now = this.clock();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }

  async cloudAvailability(): Promise<CloudAvailability> {
    this.cloud();
    return this.cloudAvailabilityNow();
  }
  async cloudConsent(): Promise<CloudConsentView> {
    return this.cloudConsentView();
  }
  async acceptCloudConsent(input: { version: string; accepted: true }): Promise<CloudConsentView> {
    this.requireCan("cloud.manage", "Seuls un administrateur ou le propriétaire peuvent accepter les conditions du Cloud.");
    const parsed = cloudAcceptConsentInput.safeParse(input);
    if (!parsed.success) throw new DataError("validation", "Cochez la case pour accepter les conditions du Cloud.", 400, parsed.error.flatten());
    if (parsed.data.version !== CLOUD_CONSENT_VERSION) throw new DataError("conflict", "Le texte de l'accord a changé : relisez-le avant d'accepter.", 409, { version: CLOUD_CONSENT_VERSION });
    const textHash = await currentConsentHash();
    const consent: CloudConsent = { id: newId(), orgId: this.s.org.id, userId: this.s.user.id, version: CLOUD_CONSENT_VERSION, textHash, acceptedAt: this.now(), ip: null };
    this.cloud().consent = consent;
    this.audit("cloud.consent.accepted", "cloud_consent", consent.id, { version: consent.version, textHash });
    this.persist();
    return this.cloudConsentView();
  }
  async cloudAccounts(): Promise<CloudAccountView[]> {
    const cloud = this.cloud();
    const since = this.cloudDayStart().getTime();
    const connections = new Map(this.s.connections.map((c) => [c.id, c]));
    return cloud.accounts.map((a) => {
      const c = connections.get(a.connectionId);
      return {
        ...a,
        connectionLabel: c?.label ?? "Compte supprimé",
        displayHandle: c && typeof c.config.displayHandle === "string" ? c.config.displayHandle : null,
        actionsToday: cloud.actions.filter((x) => x.accountId === a.id && x.kind !== "sync_inbox" && x.status !== "skipped" && new Date(x.createdAt).getTime() >= since).length,
        lastInboxSyncAt: cloud.actions.filter((x) => x.accountId === a.id && x.kind === "sync_inbox" && x.status === "done").map((x) => x.finishedAt ?? x.createdAt).sort().pop() ?? null,
      };
    });
  }
  async enableCloudAccount(connectionId: string): Promise<CloudAccount> {
    this.requireCan("cloud.manage", "Seuls un administrateur ou le propriétaire peuvent activer le Cloud.");
    const connection = this.s.connections.find((c) => c.id === connectionId);
    if (!connection) throw new DataError("not_found", "Connexion introuvable", 404);
    if (connection.provider !== "vinted") throw new DataError("validation", "Seul un compte Vinted peut être activé dans le Cloud.", 400);
    if (connection.status === "disconnected") throw new DataError("conflict", "Ce compte Vinted est déconnecté : reconnectez-le avant d'activer le Cloud.", 409);
    if (!isAutomatable(connection)) throw new DataError("validation", "Un compte Perso n'est jamais utilisé par les automatisations : changez sa catégorie pour l'activer dans le Cloud.", 400);
    await this.requireCloudConsent();
    const av = this.requireCloudAvailable();
    const cloud = this.cloud();
    const existing = cloud.accounts.find((a) => a.connectionId === connectionId);
    if (existing && existing.status !== "stopped") return existing;
    if (cloud.accounts.filter((a) => a.status !== "stopped").length >= av.maxAccounts) {
      throw new DataError("quota_exceeded", `Limite de ${av.maxAccounts} comptes Cloud atteinte pour votre organisation : arrêtez un compte avant d'en activer un autre.`, 402, { maxAccounts: av.maxAccounts });
    }
    const now = this.now();
    const account = existing
      ? this.updateCloudAccount(existing, { status: "needs_login", pausedReason: null, pausedAt: null })
      : { id: newId(), orgId: this.s.org.id, connectionId, status: "needs_login" as const, pausedReason: null, pausedAt: null, hasSession: false, sessionSavedAt: null, lastActionAt: null, warningsCount: 0, settings: { levels: ["light" as const] }, createdAt: now, updatedAt: now };
    if (!existing) cloud.accounts.push(account);
    this.audit("cloud.account.enabled", "cloud_account", account.id, { connectionId, reactivated: !!existing });
    this.persist();
    return account;
  }
  async pauseCloudAccount(id: string): Promise<CloudAccount> {
    this.requireCan("cloud.manage", "Seuls un administrateur ou le propriétaire peuvent mettre le Cloud en pause.");
    const a = this.cloudAccountById(id);
    if (a.status === "stopped") throw new DataError("conflict", "Ce compte Cloud est arrêté.", 409);
    if (a.status === "paused") return a;
    this.updateCloudAccount(a, { status: "paused", pausedReason: "client", pausedAt: this.now() });
    this.audit("cloud.account.paused", "cloud_account", id, { reason: "client" });
    this.persist();
    return a;
  }
  async resumeCloudAccount(id: string, opts: { acknowledge?: boolean } = {}): Promise<CloudAccount> {
    this.requireCan("cloud.manage", "Seuls un administrateur ou le propriétaire peuvent reprendre le Cloud.");
    const a = this.cloudAccountById(id);
    if (a.status !== "paused") throw new DataError("conflict", "Ce compte Cloud n'est pas en pause.", 409);
    const fromVinted = isVintedPauseReason(a.pausedReason);
    if (fromVinted && opts.acknowledge !== true) {
      throw new DataError("acknowledge_required", `${CLOUD_PAUSE_REASON_LABELS[a.pausedReason!]} : vérifiez le compte dans Vinted, puis confirmez en avoir pris connaissance pour reprendre.`, 409, { pausedReason: a.pausedReason });
    }
    await this.requireCloudConsent();
    this.requireCloudAvailable();
    const previousReason = a.pausedReason;
    this.updateCloudAccount(a, { status: a.hasSession ? "active" : "needs_login", pausedReason: null, pausedAt: null });
    this.audit("cloud.account.resumed", "cloud_account", id, { previousReason, acknowledged: fromVinted });
    this.persist();
    return a;
  }
  async stopCloudAccount(id: string): Promise<CloudAccount> {
    this.requireCan("cloud.manage", "Seuls un administrateur ou le propriétaire peuvent arrêter le Cloud.");
    const a = this.cloudAccountById(id);
    this.stopCloudAccountTx(a, "client");
    this.persist();
    return a;
  }
  async deleteCloudSession(id: string): Promise<CloudAccount> {
    this.requireCan("cloud.manage", "Seuls un administrateur ou le propriétaire peuvent effacer une session.");
    const a = this.cloudAccountById(id);
    const hadSession = a.hasSession;
    this.updateCloudAccount(a, { hasSession: false, sessionSavedAt: null, ...(a.status === "active" ? { status: "needs_login" as const } : {}) });
    this.audit("cloud.session.deleted", "cloud_account", id, { hadSession });
    this.persist();
    return a;
  }
  async updateCloudSettings(id: string, input: { levels: CloudActionLevel[] }): Promise<CloudAccount> {
    this.requireCan("cloud.manage", "Seuls un administrateur ou le propriétaire peuvent modifier le Cloud.");
    const parsed = cloudUpdateSettingsInput.safeParse(input);
    if (!parsed.success) throw new DataError("validation", "Réglages Cloud invalides", 400, parsed.error.flatten());
    const levels = [...new Set(parsed.data.levels)];
    if (levels.includes("heavy") && !this.cloudAvailabilityNow().heavyActionsEnabled) {
      throw new DataError("heavy_disabled", "Les actions lourdes (republier, modifier en masse) ne sont pas ouvertes sur l'adresse partagée : décision à prendre par Ibrahim.", 403);
    }
    const a = this.cloudAccountById(id);
    if (a.status === "stopped") throw new DataError("conflict", "Ce compte Cloud est arrêté.", 409);
    this.updateCloudAccount(a, { settings: { levels } });
    this.audit("cloud.account.settings_updated", "cloud_account", id, { levels });
    this.persist();
    return a;
  }
  private cloudJournalRows(filters: CloudJournalFilters): CloudAction[] {
    return this.cloud().actions
      .filter((a) => (!filters.kind || a.kind === filters.kind) && (!filters.status || a.status === filters.status) && (!filters.accountId || a.accountId === filters.accountId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async cloudJournal(filters: CloudJournalFilters): Promise<Page<CloudAction>> {
    const q = cloudJournalQuery.safeParse(filters ?? {});
    if (!q.success) throw new DataError("validation", "Filtres invalides", 400, q.error.flatten());
    return paginate(this.cloudJournalRows(q.data), q.data.page, q.data.pageSize);
  }
  /** Même export que le serveur : aucune donnée de session, aucun texte de message. */
  async exportCloudJournalCsv(filters: CloudJournalFilters): Promise<string> {
    const labels = new Map((await this.cloudAccounts()).map((a) => [a.id, a.connectionLabel]));
    const rows = this.cloudJournalRows({ kind: filters.kind, status: filters.status, accountId: filters.accountId });
    const header = ["Date", "Compte", "Action", "Niveau", "Statut", "Résultat", "Durée (s)", "Conversation", "Longueur du message"];
    const body = rows.map((r) => [
      r.createdAt,
      (r.accountId ? labels.get(r.accountId) ?? r.accountId : r.connectionId ?? ""),
      r.source === "browser" ? `${CLOUD_ACTION_KIND_LABELS[r.kind]} (navigateur)` : CLOUD_ACTION_KIND_LABELS[r.kind],
      CLOUD_ACTION_LEVEL_LABELS[r.level],
      CLOUD_ACTION_STATUS_LABELS[r.status],
      r.detail.code ? CLOUD_RUN_CODE_LABELS[r.detail.code] : r.detail.reason ? CLOUD_SKIP_REASON_LABELS[r.detail.reason as CloudSkipReason] ?? r.detail.reason : "",
      typeof r.detail.durationMs === "number" ? (r.detail.durationMs / 1000).toFixed(1).replace(".", ",") : "",
      r.detail.conversationRef ?? "",
      r.detail.messageLength ?? "",
    ]);
    this.audit("cloud.journal.exported", "cloud_action", null, { rows: rows.length });
    this.usage("export.csv", { kind: "cloud_journal" });
    this.persist();
    return toCsv([header, ...body]);
  }
  /** Fenêtre de connexion simulée : aucun navigateur, aucun ticket réel, rien ne touche Vinted. */
  async startCloudLogin(accountId: string): Promise<CloudLoginStart> {
    this.requireCan("cloud.manage", "Seuls un administrateur ou le propriétaire peuvent connecter un compte Cloud.");
    const a = this.cloudAccountById(accountId);
    if (a.status === "stopped") throw new DataError("conflict", "Ce compte Cloud est arrêté : réactivez-le d'abord.", 409);
    await this.requireCloudConsent();
    this.requireCloudAvailable();
    const cloud = this.cloud();
    for (const l of cloud.logins) if (l.accountId === accountId && l.status === "open") l.status = "cancelled";
    const now = this.clock();
    const login = { id: newId(), accountId, status: "open" as const, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + CLOUD_LOGIN_TTL_MINUTES * 60_000).toISOString() };
    cloud.logins.unshift(login);
    if (cloud.logins.length > 20) cloud.logins.length = 20;
    this.audit("cloud.login.started", "cloud_account", accountId, { loginSessionId: login.id, expiresAt: login.expiresAt, simulated: true });
    this.persist();
    return { loginSessionId: login.id, ticket: `demo-simulation-${login.id}`, expiresAt: login.expiresAt, socketUrl: null, simulated: true };
  }
  async cancelCloudLogin(loginSessionId: string): Promise<void> {
    const login = this.cloud().logins.find((l) => l.id === loginSessionId);
    if (!login) throw new DataError("not_found", "Fenêtre de connexion introuvable.", 404);
    if (login.status !== "open") return;
    login.status = "cancelled";
    this.audit("cloud.login.cancelled", "cloud_account", login.accountId, { loginSessionId });
    this.persist();
  }
  async completeSimulatedCloudLogin(loginSessionId: string): Promise<CloudAccount> {
    const login = this.cloud().logins.find((l) => l.id === loginSessionId);
    if (!login) throw new DataError("not_found", "Fenêtre de connexion introuvable.", 404);
    if (login.status !== "open") throw new DataError("conflict", "Cette fenêtre de connexion est déjà fermée.", 409);
    if (new Date(login.expiresAt).getTime() <= this.clock().getTime()) {
      login.status = "expired";
      this.persist();
      throw new DataError("login_expired", "La fenêtre de connexion a expiré : ouvrez-en une nouvelle.", 410);
    }
    const a = this.cloudAccountById(login.accountId);
    if (a.status === "stopped") {
      login.status = "cancelled";
      this.persist();
      throw new DataError("conflict", "Ce compte Cloud a été arrêté pendant la connexion : session non enregistrée.", 409);
    }
    login.status = "done";
    this.updateCloudAccount(a, { hasSession: true, sessionSavedAt: this.now(), ...(a.status === "needs_login" ? { status: "active" as const } : {}) });
    this.audit("cloud.login.completed", "cloud_account", a.id, { loginSessionId, simulated: true });
    this.persist();
    return a;
  }

  // ---------- négociation avancée, migration, fonctions « que Bleam n'a pas » (§5.12 à §5.14) ----------
  /** Limites appliquées, même ordre que le serveur : dernière mesure enregistrée, sinon les réglages (valeurs prudentes). */
  private effectiveVintedLimits(): { limits: VintedLimits; origin: VintedLimitsView["origin"] } {
    const last = ((this.s as DemoLimitsHolder).vintedLimitsHistory ?? [])[0];
    if (!last) return { limits: this.s.org.settings.automation.vintedLimits, origin: "settings" };
    return { limits: { maxCounterOffersPerConversation: last.maxCounterOffersPerConversation, offerDurationHours: last.offerDurationHours, minDelayBetweenMessagesSeconds: last.minDelayBetweenMessagesSeconds, measuredAt: last.measuredAt, source: last.source }, origin: "org_measured" };
  }
  async getVintedLimits(): Promise<VintedLimitsView> {
    const eff = this.effectiveVintedLimits();
    return { ...eff, status: vintedLimitsStatus(eff.limits), pacing: [], history: [...((this.s as DemoLimitsHolder).vintedLimitsHistory ?? [])], canRecord: { org: can(this.session().role, "org.update"), global: false } };
  }
  async recordVintedLimits(input: VintedLimitsMeasurementInput): Promise<VintedLimits> {
    if (!can(this.session().role, "org.update")) throw new DataError("forbidden", "Seuls le propriétaire et les administrateurs enregistrent une mesure.", 403);
    const parsed = vintedLimitsMeasurementInput.safeParse(input);
    if (!parsed.success) throw new DataError("validation", parsed.error.issues.map((i) => i.message).join(", "), 400);
    const limits = recordMeasuredLimits(this.effectiveVintedLimits().limits, parsed.data, this.clock());
    const st = this.s as DemoLimitsHolder;
    // Comme le serveur : une ligne d'historique datée par Selio, les réglages ne bougent pas.
    const entry: VintedLimitsRecordView = { id: newId(), orgId: st.org.id, maxCounterOffersPerConversation: limits.maxCounterOffersPerConversation, offerDurationHours: limits.offerDurationHours, minDelayBetweenMessagesSeconds: limits.minDelayBetweenMessagesSeconds, source: "measured", measuredAt: limits.measuredAt, note: null, createdAt: this.now() };
    st.vintedLimitsHistory = [entry, ...(st.vintedLimitsHistory ?? [])].slice(0, 20);
    this.audit("negotiation.limits_measured", "negotiation_limits", entry.id, { ...parsed.data });
    this.persist();
    return limits;
  }
  /** Enregistre la correspondance d'une conversion (sans le texte collé) et rend son identifiant. */
  private keepMigrationDraft(r: Omit<MigrationConversion, "id">): MigrationConversion {
    const st = this.s as DemoMigrationHolder;
    const id = newId();
    st.migrationDrafts = [{ id, mapping: r.mapping, status: "draft" as const }, ...(st.migrationDrafts ?? [])].slice(0, 20);
    this.persist();
    return { ...r, id };
  }
  async convertMigration(input: MigrationConvertInput): Promise<MigrationConversion> {
    if (!can(this.session().role, "org.update")) throw new DataError("forbidden", "Seuls le propriétaire et les administrateurs importent des réglages.", 403);
    const r = await demoConvertMigration(input);
    this.usage("ai.request", { kind: "settings_migration" });
    return this.keepMigrationDraft(r);
  }
  async importMigrationFile(input: MigrationFileInput): Promise<MigrationConversion> {
    if (!can(this.session().role, "org.update")) throw new DataError("forbidden", "Seuls le propriétaire et les administrateurs importent des réglages.", 403);
    return this.keepMigrationDraft(demoImportMigrationFile(input));
  }
  async applyMigration(input: MigrationApplyInput): Promise<MigrationApplyView> {
    if (!can(this.session().role, "org.update")) throw new DataError("forbidden", "Seuls le propriétaire et les administrateurs importent des réglages.", 403);
    const st = this.s as DemoMigrationHolder;
    // Comme le serveur : seule une correspondance enregistrée par la conversion s'applique, une seule fois.
    const draft = (st.migrationDrafts ?? []).find((d) => d.id === input.mappingId);
    if (!draft) throw new DataError("not_found", "Migration introuvable : convertissez d'abord vos réglages.", 404);
    if (draft.status === "applied") throw new DataError("conflict", "Cette migration est déjà appliquée.", 409);
    const r = demoApplyMigration(st.org.settings, draft.mapping, input);
    draft.status = "applied";
    st.org = { ...st.org, settings: r.settings, updatedAt: this.now() };
    const rulesUpdated: MigrationApplyView["rulesUpdated"] = [];
    for (const [kind, config] of Object.entries(r.ruleConfigs) as [AutomationRule["kind"], Partial<AutomationRule["config"]>][]) {
      const existing = st.rules.find((x) => x.kind === kind);
      if (existing) await this.updateRule(existing.id, { config: { ...existing.config, ...config } });
      else await this.createRule({ name: "Relance importée", kind, enabled: false, config });
      rulesUpdated.push(kind);
    }
    this.audit("settings.migrated", "organization", st.org.id, { applied: r.applied.length, skipped: r.skipped.length, source: r.mapping.source, mappingId: draft.id });
    this.persist();
    return { organization: st.org, applied: r.applied, skipped: r.skipped, rulesUpdated };
  }
  // ---------- export / import des filtres et actions groupées (mêmes règles que le serveur) ----------
  private requireRadarWrite(): void {
    if (!can(this.session().role, "radar.write")) throw new DataError("forbidden", "Votre rôle ne permet pas de modifier les filtres.", 403);
  }
  private trackFiltersIfAny(): TrackFilter[] {
    return this.s.subscription.quotas.trackFiltersFollowed > 0 ? this.track().filters : [];
  }
  private classifyImport(parsed: ParsedFiltersFile) {
    const quota = this.s.subscription.quotas.trackFiltersFollowed;
    const existing = this.trackFiltersIfAny();
    const room = { available: quota > 0, used: existing.length, quota, remaining: Math.max(0, quota - existing.length), plan: this.s.subscription.plan };
    const upsell = room.plan === "pro" ? ` L'offre Agence en suit ${quotasForPlan("agence").trackFiltersFollowed}.` : "";
    const quotaMessage = `Limite de votre offre atteinte (${PLAN_LABELS[this.s.subscription.plan]} : ${quota} filtres Track suivis) : ce filtre n'est pas importé.${upsell}`;
    const classified = classifyFilterRows(parsed.rows, {
      botKeys: new Set((this.radar(), this.s.searches).map((s) => filterCriteriaKey(s.criteria))),
      trackKeys: new Set(existing.map((f) => f.fingerprint)), trackKeyOf: (c) => demoFingerprint(c),
      track: { available: room.available, remaining: room.remaining, unavailableMessage: TRACK_UNAVAILABLE_MESSAGE, quotaMessage },
    });
    return { classified, room, quotaMessage };
  }
  private importPreview(parsed: ParsedFiltersFile, fileName: string): FiltersImportPreview {
    const { classified, room } = this.classifyImport(parsed);
    const count = (s: string) => classified.filter((r) => r.status === s).length;
    return {
      fileName, format: parsed.format, rows: classified.map(({ draft: _d, ...r }) => r),
      counts: { total: classified.length, ready: count("ready"), duplicates: count("duplicate"), errors: count("error"), overQuota: count("over_quota"), bot: classified.filter((r) => r.target === "bot").length, track: classified.filter((r) => r.target === "track").length },
      track: room, settings: { found: parsed.settings !== null, fields: botSettingsFields(parsed.settings) }, warnings: parsed.warnings, truncated: parsed.truncated,
    };
  }
  private parseImport(input: FiltersImportInput) {
    const r = filtersImportInputSchema.safeParse(input);
    if (!r.success) throw new DataError("validation", "Fichier trop lourd (2 Mo au plus) ou illisible.", 400);
    return { input: r.data, parsed: parseFiltersFile(r.data.content, { target: r.data.target, parseUrl: parseSearchUrl }) };
  }
  async exportFilters(scope: FiltersExportScope, format: FiltersExportFormat) {
    this.radar();
    const searches = scope === "track" ? null : (this.radar(), this.s.searches);
    const trackFilters = scope === "bot" ? null : this.trackFiltersIfAny();
    const a = this.s.org.settings.autoBuy;
    const name = scope === "bot" ? "selio-bot-recherches" : scope === "track" ? "selio-track-filtres" : "selio-filtres";
    this.audit("filters.exported", "organization", this.s.org.id, { scope, format });
    const fileName = `${name}-${this.now().slice(0, 10)}.${format}`;
    if (format === "csv") return { fileName, content: filtersToCsv({ searches, trackFilters }, { searchUrl: (c) => buildSearchUrl(c) }), contentType: "text/csv;charset=utf-8" };
    const file = buildFiltersExport({ exportedAt: this.now(), searches, trackFilters, settings: searches ? { radar: { ...this.s.org.settings.radar }, autoBuy: { threshold: a.threshold, dailyCapCents: a.dailyCapCents, maxItemCents: a.maxItemCents, cancelWindowMinutes: a.cancelWindowMinutes } } : null });
    return { fileName, content: JSON.stringify(file, null, 2), contentType: "application/json;charset=utf-8" };
  }
  async previewFiltersImport(input: FiltersImportInput): Promise<FiltersImportPreview> {
    this.requireRadarWrite();
    const { input: i, parsed } = this.parseImport(input);
    return this.importPreview(parsed, i.fileName);
  }
  async importFilters(input: FiltersImportInput): Promise<FiltersImportResult> {
    this.requireRadarWrite();
    const { input: i, parsed } = this.parseImport(input);
    if (parsed.format === "unknown") throw new DataError("validation", parsed.warnings[0] ?? "Aucun filtre reconnu dans ce fichier.", 400);
    const { classified, quotaMessage } = this.classifyImport(parsed);
    const created = { bot: 0, track: 0 };
    const skipped = { duplicates: classified.filter((r) => r.status === "duplicate").length, errors: classified.filter((r) => r.status === "error").length, overQuota: classified.filter((r) => r.status === "over_quota").length };
    const now = this.now();
    for (const row of classified.filter((r) => r.status === "ready")) {
      const d = row.draft;
      if (d.target === "bot") {
        const s = radarSearchCreateSchema.parse({ name: d.name, criteria: d.criteria, enabled: d.enabled, ...d.bot, priority: false, connectionId: null });
        this.radar();
        this.s.searches.unshift(withSearchDefaults({ ...s, provider: s.source === "cloud" ? "vinted" : "demo", id: newId(), orgId: this.s.org.id, lastRunAt: null, createdAt: now, updatedAt: now } as RadarSearch));
        created.bot++;
      } else {
        this.track().filters.push({ id: newId(), orgId: this.s.org.id, name: d.name, criteria: completeCriteria(d.criteria), fingerprint: demoFingerprint(d.criteria), enabled: d.enabled, alertRules: DEFAULT_ALERT_RULES, lastReadAt: null, nextReadAt: null, createdAt: now, updatedAt: now });
        created.track++;
      }
    }
    const settingsApplied: string[] = [];
    const messages: string[] = [];
    if (i.applySettings && parsed.settings) {
      const radar = { ...this.s.org.settings.radar, ...(parsed.settings.radar ?? {}) };
      let autoBuy = this.s.org.settings.autoBuy;
      settingsApplied.push(...Object.keys(parsed.settings.radar ?? {}));
      if (parsed.settings.autoBuy && Object.keys(parsed.settings.autoBuy).length) {
        if (can(this.session().role, "purchase.execute")) {
          autoBuy = { ...autoBuy, ...parsed.settings.autoBuy, enabled: autoBuy.enabled, connectionId: autoBuy.connectionId };
          settingsApplied.push(...Object.keys(parsed.settings.autoBuy));
        } else messages.push("Limites de l'achat automatique non appliquées : réservées au titulaire du compte.");
      }
      this.s.org = { ...this.s.org, settings: { ...this.s.org.settings, radar, autoBuy } };
    }
    if (created.bot + created.track === 0 && settingsApplied.length === 0) throw new DataError("validation", "Aucun filtre à importer : toutes les lignes sont des doublons, en erreur ou hors limite de l'offre.", 400);
    if (skipped.overQuota > 0) messages.push(`${skipped.overQuota} filtre(s) Track non importé(s) : ${quotaMessage}`);
    this.audit("filters.imported", "organization", this.s.org.id, { created, skipped });
    this.persist();
    return { created, skipped, settingsApplied, messages };
  }
  private parseBulk(input: FiltersBulkInput) {
    this.requireRadarWrite();
    const r = filtersBulkInputSchema.safeParse(input);
    if (!r.success) throw new DataError("validation", r.error.issues[0]?.message ?? "Action invalide", 400);
    return { action: r.data.action, ids: [...new Set(r.data.ids)] };
  }
  async bulkSearches(input: FiltersBulkInput): Promise<FiltersBulkResult> {
    const { action, ids } = this.parseBulk(input);
    this.radar();
    const done: string[] = [];
    const refused: FiltersBulkResult["refused"] = [];
    const now = this.now();
    for (const id of ids) {
      const s = this.s.searches.find((x) => x.id === id);
      if (!s) { refused.push({ id, reason: "Recherche introuvable." }); continue; }
      if (action === "delete") {
        this.s.searches = this.s.searches.filter((x) => x.id !== id);
        this.s.opportunities = this.s.opportunities.filter((o) => o.searchId !== id);
        done.push(id);
      } else if (action === "duplicate") {
        const copy = withSearchDefaults({ ...s, id: newId(), name: `${s.name.slice(0, 110)} (copie)`, priority: false, lastRunAt: null, lastReadAt: null, createdAt: now, updatedAt: now });
        this.s.searches.unshift(copy);
        done.push(copy.id);
      } else {
        const enabled = action === "enable";
        if (s.enabled !== enabled) Object.assign(s, { enabled, updatedAt: now }, enabled && s.suspendedReason ? { suspendedReason: null, consecutiveFailures: 0 } : {});
        done.push(id);
      }
    }
    this.audit("radar.searches_bulk", "radar_search", null, { action, done: done.length, refused: refused.length });
    this.persist();
    return { action, done: done.length, ids: done, refused };
  }
  async bulkTrackFilters(input: FiltersBulkInput): Promise<FiltersBulkResult> {
    const { action, ids } = this.parseBulk(input);
    if (action === "duplicate") throw new DataError("validation", "Un filtre Track ne se duplique pas : deux filtres aux mêmes critères sont la même lecture. Créez un filtre avec d'autres critères.", 400);
    const quota = this.s.subscription.quotas.trackFiltersFollowed;
    if (action === "enable") this.requireTrack();
    const track = this.track();
    const done: string[] = [];
    const refused: FiltersBulkResult["refused"] = [];
    let active = track.filters.filter((f) => f.enabled).length;
    for (const id of ids) {
      const f = track.filters.find((x) => x.id === id);
      if (!f) { refused.push({ id, reason: "Filtre introuvable." }); continue; }
      if (action === "delete") {
        track.filters = track.filters.filter((x) => x.id !== id);
        done.push(id);
        continue;
      }
      const enabled = action === "enable";
      if (f.enabled !== enabled) {
        if (enabled && active >= quota) { refused.push({ id, reason: `Quota de filtres suivis atteint (${quota}) : coupez un filtre pour en réactiver un autre.` }); continue; }
        f.enabled = enabled;
        f.updatedAt = this.now();
        if (enabled) active++;
      }
      done.push(id);
    }
    this.audit("track.filters_bulk", "track_filter", null, { action, done: done.length, refused: refused.length });
    this.persist();
    return { action, done: done.length, ids: done, refused };
  }
  /** Démonstration : l'archive est lue dans le navigateur avec les mêmes limites que le serveur. */
  async importMigrationZip(input: MigrationZipInput): Promise<MigrationZipView> {
    if (!can(this.session().role, "org.update")) throw new DataError("forbidden", "Seuls le propriétaire et les administrateurs importent des réglages.", 403);
    const parsed = migrationZipInputSchema.safeParse(input);
    const buf = parsed.success ? decodeBase64Archive(parsed.data.contentBase64) : null;
    if (!parsed.success || !buf) throw new DataError("validation", "Archive illisible ou trop lourde (8 Mo au plus).", 400);
    let a: ReturnType<typeof analyzeMigrationZip>;
    try {
      a = analyzeMigrationZip(buf, { parseUrl: parseSearchUrl });
    } catch (e) {
      if (e instanceof ZipSafetyError) throw new DataError("zip_refused", e.message, 400);
      throw e;
    }
    const settings = a.settingsCandidates.length
      ? this.keepMigrationDraft({ mapping: suggestMappingFromCandidates(a.settingsCandidates, parsed.data.declaredSource ?? "unknown"), rejected: [], via: "file", fileFormat: null, simulated: false })
      : null;
    const filters = a.filterRows.length ? { preview: this.importPreview({ format: "json", rows: a.filterRows, settings: null, warnings: [], truncated: false }, parsed.data.fileName || "archive.zip"), payload: rowsToImportPayload(a.filterRows) } : null;
    this.audit("migration.zip_imported", "migration_mapping", settings?.id ?? null, { files: a.files.length, filters: a.filterRows.length });
    this.persist();
    return { files: a.files, settings, filters, warnings: a.warnings };
  }
  async suggestBundles(): Promise<BundleSuggestionView[]> {
    const st = this.s;
    return demoBundles({ items: st.items, conversations: st.conversations, customers: st.customers, settings: st.org.settings, now: this.clock() });
  }
  async getEndToEndMargins(period: PeriodPreset): Promise<EndToEndMarginsView> {
    const st = this.s;
    return demoEndToEndMargins({ items: st.items, orders: st.orders, purchases: st.purchases, period, now: this.clock(), rules: st.org.settings.margin });
  }
  async getDeclarationThresholds(): Promise<DeclarationThresholdsView> {
    return demoThresholds(this.s.orders, this.s.org.settings, this.clock());
  }

  // ---------- démo ----------
  async resetDemo(): Promise<void> {
    this.state = buildDemoState(this.clock());
    this.audit("demo.reset", null, null, {});
    this.persist();
  }
}
