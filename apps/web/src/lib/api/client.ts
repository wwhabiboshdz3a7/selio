import type { AccountingBook } from "@selio/contracts";
import { LEGACY_SERVER_CAPABILITIES, type AdminAddToMyOrgInput, type CheckoutPreview, type InviteOutcome, type ServerCapabilities } from "@selio/contracts";
import { cloudWsBaseUrl } from "../env";
import type { AccountHealthView } from "@selio/contracts";
import type { ConnectionListingCount, ItemChannelsMap, ItemListing, ItemListingCreate, ItemListingUpdate, MarkSoldOnInput, StockSyncOverview } from "@selio/contracts";
import type { LearnedStudioRules, MarkSoldOnResult } from "../data/types";
import type { StudioDrop } from "@selio/contracts";
import type {
  AiRequest, AiStatus, AuditLog, ListingGenerationInput, AutomationRule, AutomationRuleCreate, BulkItemAction, ConnectionCreate, ConnectionTestResult, ConnectionUpdate, Conversation, ConversationQuery, Customer, CustomerCreate, CustomerQuery, CustomerUpdate, ExtensionToken, InventoryEvent, InventoryItem, InventoryItemCreate, InventoryItemUpdate, InventoryQuery, Job, JobQuery, MarketplaceConnection, Membership, Message, Opportunity, Order, OrderCreate, OrderQuery, OrderStatus, Organization, OrgSettings, Page, Plan, PurchaseRequest, RadarSearch, RadarSearchCreate, Role, Shipment, Subscription, UsageEvent, User,
} from "@selio/contracts";
import type { ConnectorDescriptor } from "@selio/connectors";
import type { ActivityPage, ActivityQuery, ItemSummary, UserPreferences, UserPreferencesUpdate } from "@selio/contracts";
import type { WebSearchAnswer } from "@selio/contracts";
import type { AdvisorRequest, AdvisorRequestInput, AdvisorRequestResult, HelpAnswer } from "@selio/contracts";
import type { RealTestRunView, RealTestsLaunchInput, RealTestsOverview } from "@selio/contracts";
import type { StockAutopilotOverview, StockAutopilotUpdate, StockEvent, StockEventQuery, StockRunSummary } from "@selio/contracts";
import type { AccountStats, NegotiationResult, PeriodPreset } from "@selio/domain";
import { DataError, type AdminOverview, type AdminUsageReport, type AnalyticsData, type AnalyticsFilters, type AutoBuyRunResult, type AutomationState, type DressingData, type DressingQuery, type MarketData, type MarketQuery, type ConversationDetail, type CustomerTimeline, type DataClient, type OverviewData, type ServiceStatus, type Session, type SuggestionResult, type UsageSummary } from "../data/types";
import type { AutoBuyStatus, OpportunityDetail, PushConfig, PushTestResult, RadarMetricsView, RadarRunResult, RadarSettingsResult, ResumeResult } from "../data/types";
import { autoBuySettings, type PushSubscriptionInput, type PushSubscriptionView, type RadarSettingsUpdate } from "@selio/contracts";
import { normalizeAutoBuyStatus, normalizePushConfig } from "../radar";
import type { AiHealthData, OrgPlan } from "../data/types";
import type { BillingCycle, Invoice, InvoiceView, PaidPlan, TrackSource, UsageCounter, WhiteLabel, WhiteLabelInput } from "@selio/contracts";
import type { CheckoutOutcome, CloudAccountView, CloudAvailabilityView, CloudJournalFilters, CloudLoginStart } from "../data/types";
import type { BotSummary, ResponseStats } from "@selio/contracts";
import type { CloudAccount, CloudAction, CloudActionLevel, CloudConsentView, CloudLoginTicket } from "@selio/contracts";
import { loginSocketUrl } from "../cloud/login-protocol";
import type { TrackAdminStatus, TrackAlertRulesInput, TrackFilterAlerts, TrackManualPauseInput } from "@selio/contracts";
import type { PriceEstimate, PriceEstimateInput, TrackFilter, TrackFilterCreate, TrackFilterUpdate, TrackPhotoSearch, TrackPhotoSearchInput, TrackSalesFeed, TrackScan, TrackScanInput } from "@selio/contracts";
import type { PricingModelView, StudioDraft, TrackTrendsView, TrackUsageView } from "../data/types";
import type { StoredStudioPhoto, StudioGenerateFromPrepInput, StudioPrepAnswersInput, StudioPrepareOptions, StudioPrepareRequest, StudioPrepResultView, StudioPrepView, ValidatePrepResultView, WornPhotoRequestInput, WornPhotosView, WornPhotoStatusView, WornPhotoView } from "../data/types";
import { buildUsageCounter, type GeneratorPhoto } from "@selio/contracts";
import { buildTrackUsage } from "../track";
import type { MigrationApplyInput, MigrationConvertInput, MigrationFileInput, VintedLimits, VintedLimitsMeasurementInput } from "@selio/contracts";
import type { HealthDetailsView, ReferralView, StudioDraftInput } from "../data/types";
import type { Photo, ReferralOverview } from "@selio/contracts";
import type { AdminAccountDetail, AdminAccountRow, AdminAccountsQuery, AdminGrantInput, AdminGrowth, AdminQualificationInput } from "@selio/contracts";
import type { CommercialOffer, OfferInput, OfferRedemption, OfferUpdate, PaymentMethodKey, PaymentMethodSettings, PromoCheckResult, PublicOffer } from "@selio/contracts";
import type { BetaStatus, SignupCodeCheck } from "@selio/contracts";
import type { OfferDeleteResult, PromoApplyResult } from "../data/types";
import type { BundleSuggestionView, DeclarationThresholdsView, EndToEndMarginsView, MigrationApplyView, MigrationConversion, MigrationZipView, VintedLimitsView } from "../data/types";
import type { FiltersBulkInput, FiltersBulkResult, FiltersExportFormat, FiltersExportScope, FiltersImportInput, FiltersImportPreview, FiltersImportResult, MigrationZipInput } from "@selio/contracts";

/** Parrainage fermé : rien à afficher (aucun code, aucun lien). */
const REFERRAL_DISABLED: ReferralOverview = { enabled: false, code: null, shareUrl: null, referred: { pending: 0, qualified: 0, credited: 0, refused: 0 }, creditsAvailable: 0, creditsConsumed: 0, referredBy: null };

type Query = Record<string, string | number | boolean | undefined | null>;

/** Réponse de GET /api/track/usage (apps/api/src/routes/track.ts). */
interface ApiTrackUsage {
  plan: string;
  period: { from: string; to: string };
  counters: { filtersFollowed: UsageCounter; scans: UsageCounter; photoSearches: UsageCounter };
  historyMonths: number;
  history?: { month: string; scans: number; photoSearches: number }[];
  source?: TrackSource;
  sourceLabel?: string;
  notices?: string[];
}

/** Réponse de GET /api/studio/worn (apps/api/src/routes/studio.ts). */
interface ApiWornPhotos {
  jobs: WornPhotoView[];
  quota: { used: number; quota: number; remaining: number };
  provider: { name: string; configured: boolean; message?: string };
  overage: { enabled: boolean; unitCents: number; proposal: boolean };
  nightWindow: { startHour: number; endHour: number; timezone: string; nextStart: string; nextEnd: string; inWindow: boolean };
}

/** État des photos portées pour l'écran, à partir de la réponse du serveur et de l'abonnement. */
export function wornStatusFromApi(r: ApiWornPhotos, sub: Subscription | null): WornPhotoStatusView {
  const billable = !!sub && sub.cardOnFile && sub.provider === "stripe" && (sub.status === "active" || sub.status === "trialing") && !sub.cancelAtPeriodEnd;
  return {
    counter: buildUsageCounter(r.quota.used, r.quota.quota),
    planQuota: r.quota.quota,
    overage: { enabled: r.overage.enabled === true, unitCents: r.overage.unitCents, proposal: r.overage.proposal !== false, billable },
    window: { startHour: r.nightWindow.startHour, endHour: r.nightWindow.endHour, timezone: r.nightWindow.timezone },
    nextWindow: { start: r.nightWindow.nextStart, end: r.nightWindow.nextEnd, inWindow: r.nightWindow.inWindow },
    provider: { name: r.provider.name, configured: r.provider.configured === true, message: r.provider.message ?? null },
  };
}

function qs(q: Query | undefined): string {
  if (!q) return "";
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Réponses d'une passerelle quand l'API ne répond pas (redémarrage, tunnel coupé). */
const GATEWAY_STATUSES = new Set([502, 503, 504]);
/** Tâches longues en arrière-plan (Studio) : intervalle de lecture du résultat et attente maximale. */
export const BACKGROUND_TASK_POLL_MS = 2_000;
export const BACKGROUND_TASK_MAX_MS = 10 * 60_000;
/** Assistant : lecture plus fréquente pendant que la réponse s'écrit (affichage mot après mot). */
export const HELP_LIVE_POLL_MS = 600;
/** Attentes avant de relancer une lecture quand le serveur est momentanément injoignable. */
export const RETRY_DELAYS_MS = [800, 2500];
export const SERVER_UNAVAILABLE_MESSAGE = "Le serveur Selio est momentanément injoignable (redémarrage ou maintenance). Réessayez dans quelques instants.";

export const UNREADABLE_RESPONSE_MESSAGE = "La réponse du serveur n'a pas pu être lue. Réessayez dans un instant ; si le problème continue, rechargez la page.";

/**
 * Message en français pour un statut HTTP sans message exploitable (page HTML d'un proxy, corps vide, JSON brut) :
 * jamais « Erreur 500 », « Internal Server Error », une pile d'appels ou du JSON à l'écran.
 */
export function httpStatusMessage(status: number): string {
  if (status === 400) return "La demande n'a pas pu être traitée : vérifiez les informations saisies.";
  if (status === 401) return "Votre session a expiré : reconnectez-vous.";
  if (status === 403) return "Vous n'avez pas les droits pour cette action.";
  if (status === 404) return "Élément introuvable : il a peut-être été supprimé.";
  if (status === 409) return "Conflit : l'élément a changé entre-temps. Rechargez la page puis réessayez.";
  if (status === 413) return "Envoi trop lourd : réduisez la taille des fichiers.";
  if (status === 429) return "Trop de requêtes en peu de temps : patientez une minute avant de réessayer.";
  if (status >= 500) return "Le serveur a rencontré un problème inattendu. Réessayez dans un instant ; vos données ne sont pas perdues.";
  return "La demande n'a pas abouti. Réessayez dans un instant.";
}

/** Erreur d'une réponse non 2xx : le message du serveur (`{ error: { code, message } }`) s'il est lisible, sinon un message clair. */
async function httpError(res: Response): Promise<DataError> {
  let err: { code?: unknown; message?: unknown; details?: unknown } | undefined;
  try {
    const text = await res.text();
    err = text ? (JSON.parse(text) as { error?: typeof err } | null)?.error : undefined;
  } catch {
    err = undefined;
  }
  const code = typeof err?.code === "string" ? err.code : res.status >= 500 ? "internal" : "http";
  // Un message de serveur trop technique (anglais d'un proxy, pile d'appels) est remplacé par le message clair du statut.
  const raw = typeof err?.message === "string" ? err.message.trim() : "";
  const technical = !raw || code === "internal" || /Internal Server Error|Bad Gateway|stack|\bat \S+:\d+|^\s*[[{<]|Error:/i.test(raw);
  return new DataError(code, technical ? httpStatusMessage(res.status) : raw, res.status, err?.details);
}

/**
 * Client du mode connecté : appels HTTP vers l'API Selio (apps/api), cookie
 * de session HttpOnly, aucune donnée fictive en repli. Les erreurs sont
 * remontées telles quelles pour un affichage honnête.
 */
export class ApiClient implements DataClient {
  readonly mode = "connected" as const;
  constructor(private readonly baseUrl: string) {}

  private async request<T>(method: string, path: string, body?: unknown, opts: { raw?: boolean } = {}): Promise<T> {
    // Une lecture (GET) est relancée quand le serveur est momentanément injoignable : passerelle 502/503/504
    // (redémarrage de l'API, tunnel coupé) ou réseau. Une écriture n'est jamais rejouée (pas de double envoi).
    const delays = method === "GET" ? RETRY_DELAYS_MS : [];
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.requestOnce<T>(method, path, body, opts);
      } catch (e) {
        if (!(e instanceof DataError) || e.code !== "unavailable" || attempt >= delays.length) throw e;
        await new Promise((r) => setTimeout(r, delays[attempt]));
      }
    }
  }

  private async requestOnce<T>(method: string, path: string, body?: unknown, opts: { raw?: boolean } = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        credentials: "include",
        headers: { accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new DataError("unavailable", SERVER_UNAVAILABLE_MESSAGE, 0, e);
    }
    // Passerelle (Netlify, tunnel) sans réponse de l'API : jamais d'« Erreur 502 » brute à l'écran.
    if (GATEWAY_STATUSES.has(res.status)) throw new DataError("unavailable", SERVER_UNAVAILABLE_MESSAGE, res.status);
    if (opts.raw) {
      if (!res.ok) throw await httpError(res);
      return (await res.text()) as unknown as T;
    }
    if (res.status === 204) return undefined as T;
    if (!res.ok) throw await httpError(res);
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      throw new DataError("internal", UNREADABLE_RESPONSE_MESSAGE, res.status);
    }
    return json as T;
  }
  private get<T>(path: string, q?: Query) { return this.request<T>("GET", path + qs(q)); }
  private post<T>(path: string, body?: unknown) { return this.request<T>("POST", path, body ?? {}); }
  private patch<T>(path: string, body?: unknown) { return this.request<T>("PATCH", path, body ?? {}); }
  private del<T>(path: string) { return this.request<T>("DELETE", path); }

  getSession() { return this.get<Session | null>("/api/auth/session"); }
  login(input: { email: string; password: string }) { return this.post<Session>("/api/auth/login", input); }
  register(input: { email: string; password: string; displayName: string; orgName: string; referralCode?: string; promoCode?: string }) {
    // Un code vide n'est pas envoyé (le serveur l'ignorerait de toute façon) ; il n'est jamais bloquant.
    const { referralCode, promoCode, ...rest } = input;
    return this.post<Session>("/api/auth/register", { ...rest, ...(referralCode?.trim() ? { referralCode: referralCode.trim() } : {}), ...(promoCode?.trim() ? { promoCode: promoCode.trim() } : {}) });
  }
  logout() { return this.post<void>("/api/auth/logout"); }
  switchOrg(orgId: string) { return this.post<Session>("/api/auth/switch-org", { orgId }); }
  requestPasswordReset(email: string) { return this.post<void>("/api/auth/password/forgot", { email }); }
  resetPassword(input: { token: string; password: string }) { return this.post<void>("/api/auth/password/reset", input); }
  acceptInvite(input: { token: string; password: string; displayName?: string }) { return this.post<Session>("/api/auth/invite/accept", input); }

  updateOrg(input: { name?: string; settings?: Partial<OrgSettings> }) { return this.patch<Organization>("/api/org", input); }
  listMembers() { return this.get<(Membership & { user: User })[]>("/api/org/members"); }
  inviteMember(input: { email: string; role: Role }) { return this.post<Membership & { user: User; invite?: InviteOutcome }>("/api/org/members", input); }
  updateMemberRole(membershipId: string, role: Role) { return this.patch<void>(`/api/org/members/${membershipId}`, { role }); }
  removeMember(membershipId: string) { return this.del<void>(`/api/org/members/${membershipId}`); }
  completeOnboardingStep(step: string) { return this.post<Organization>(`/api/org/onboarding/${encodeURIComponent(step)}`); }
  /**
   * GET /api/referral. Parrainage désactivé (REFERRAL_ENABLED=false) ou route absente : `enabled: false`,
   * la page et le lien restent masqués. Jamais « proposition » en connecté : c'est le serveur qui décide.
   */
  async getReferral(): Promise<ReferralView> {
    try {
      const r = await this.get<ReferralOverview>("/api/referral");
      return { ...r, proposal: false };
    } catch (e) {
      if (e instanceof DataError && e.status === 404) return { ...REFERRAL_DISABLED, proposal: false };
      throw e;
    }
  }

  // Offres commerciales : bandeau public (sans session), code promo, offre de l'organisation.
  async getOfferBanner(): Promise<PublicOffer[]> {
    return (await this.get<{ offers: PublicOffer[] }>("/api/offers/banner")).offers;
  }
  checkPromoCode(input: { code: string; plan?: PaidPlan; cycle?: BillingCycle }) { return this.post<PromoCheckResult>("/api/offers/check", input); }
  checkSignupCode(code: string) { return this.post<SignupCodeCheck>("/api/offers/check-signup", { code }); }
  async markBetaWelcomeSeen(): Promise<BetaStatus | null> {
    return (await this.post<{ beta: BetaStatus | null }>("/api/beta/welcome", {})).beta;
  }
  async getOrgOffer(): Promise<OfferRedemption | null> {
    return (await this.get<{ redemption: OfferRedemption | null }>("/api/billing/offer")).redemption;
  }
  applyPromoCode(input: { code: string; plan?: PaidPlan }) { return this.post<PromoApplyResult>("/api/billing/offer", input); }

  listItems(query: Partial<InventoryQuery>) { return this.get<Page<InventoryItem>>("/api/items", query as Query); }
  listItemBrands() { return this.get<string[]>("/api/items/brands"); }
  listSoldFacets() { return this.get<{ brands: string[]; categories: string[]; fromSales: boolean }>("/api/items/sold-facets"); }
  getItem(id: string) { return this.get<InventoryItem>(`/api/items/${id}`); }
  createItem(input: InventoryItemCreate) { return this.post<InventoryItem>("/api/items", input); }
  publishToVinted(itemIds: string[]) { return this.post<{ queued: number; refused: { itemId: string; reason: string }[] }>("/api/items/publish-vinted", { itemIds }); }
  createStudioDraft(input: StudioDraftInput) { return this.post<InventoryItem>("/api/studio/drafts", input); }
  updateItem(id: string, input: InventoryItemUpdate) { return this.patch<InventoryItem>(`/api/items/${id}`, input); }
  setItemStatus(id: string, status: InventoryItem["status"]) { return this.post<InventoryItem>(`/api/items/${id}/status`, { status }); }
  deleteItem(id: string) { return this.del<void>(`/api/items/${id}`); }
  /** POST /api/items/:id/photos : ajout de photos seulement (« items.photos.write », contributeur photos compris). */
  addItemPhotos(id: string, photos: Photo[]) { return this.post<InventoryItem>(`/api/items/${id}/photos`, { photos }); }
  bulkItems(action: BulkItemAction) { return this.post<{ affected: number }>("/api/items/bulk", action); }
  importItems(items: InventoryItemCreate[]) { return this.post<{ created: number }>("/api/items/import", { items }); }
  exportItemsCsv() { return this.request<string>("GET", "/api/items/export.csv", undefined, { raw: true }); }
  itemHistory(id: string) { return this.get<InventoryEvent[]>(`/api/items/${id}/history`); }
  itemSummary() { return this.get<ItemSummary>("/api/items/summary"); }
  listActivity(query: ActivityQuery) { return this.get<ActivityPage>("/api/activity", query as Query); }
  getPreferences() { return this.get<UserPreferences>("/api/auth/preferences"); }
  updatePreferences(patch: UserPreferencesUpdate) { return this.patch<UserPreferences>("/api/auth/preferences", patch); }

  listCustomers(query: Partial<CustomerQuery>) { return this.get<Page<Customer & { orderCount: number; revenueCents: number }>>("/api/customers", query as Query); }
  getCustomerTimeline(id: string) { return this.get<CustomerTimeline>(`/api/customers/${id}/timeline`); }
  createCustomer(input: CustomerCreate) { return this.post<Customer>("/api/customers", input); }
  updateCustomer(id: string, input: CustomerUpdate) { return this.patch<Customer>(`/api/customers/${id}`, input); }
  mergeCustomers(keepId: string, mergeId: string) { return this.post<Customer>(`/api/customers/${keepId}/merge`, { mergeId }); }

  listConversations(query: Partial<ConversationQuery>) { return this.get<Page<Conversation & { customer: Customer; item: InventoryItem | null }>>("/api/conversations", query as Query); }
  getConversation(id: string) { return this.get<ConversationDetail>(`/api/conversations/${id}`); }
  markConversationRead(id: string) { return this.post<void>(`/api/conversations/${id}/read`); }
  setConversationStatus(id: string, status: Conversation["status"]) { return this.post<void>(`/api/conversations/${id}/status`, { status }); }
  setConversationBot(id: string, paused: boolean) { return this.post<Conversation>(`/api/conversations/${encodeURIComponent(id)}/bot`, { paused }); }
  createDraft(input: { conversationId: string; body: string; offerCents?: number | null }) { return this.post<Message>(`/api/conversations/${input.conversationId}/drafts`, { body: input.body, offerCents: input.offerCents ?? null }); }
  updateDraft(messageId: string, body: string) { return this.patch<Message>(`/api/messages/${messageId}`, { body }); }
  deleteDraft(messageId: string) { return this.del<void>(`/api/messages/${messageId}`); }
  sendMessage(messageId: string) { return this.post<Message>(`/api/messages/${messageId}/send`); }
  suggestReply(conversationId: string) { return this.post<SuggestionResult>(`/api/conversations/${conversationId}/suggest`); }
  evaluateOffer(conversationId: string, offerCents: number) { return this.post<NegotiationResult>(`/api/conversations/${conversationId}/evaluate`, { offerCents }); }
  simulateIncomingMessage(conversationId: string | null, body?: string) { return this.post<Conversation>("/api/conversations/simulate", { conversationId, body }); }

  listOrders(query: Partial<OrderQuery>) { return this.get<Page<Order & { item: InventoryItem | null; customer: Customer | null }>>("/api/orders", query as Query); }
  getOrder(id: string) { return this.get<{ order: Order; item: InventoryItem | null; customer: Customer | null; shipment: Shipment | null; marginCents: number }>(`/api/orders/${id}`); }
  createOrder(input: OrderCreate) { return this.post<{ order: Order; created: boolean }>("/api/orders", input); }
  updateOrder(id: string, input: Partial<Pick<Order, "salePriceCents" | "platformFeeCents" | "shippingCostCents" | "otherCostsCents">>) { return this.patch<Order>(`/api/orders/${id}`, input); }
  transitionOrder(id: string, status: OrderStatus, note?: string) { return this.post<Order>(`/api/orders/${id}/transition`, { status, note }); }
  updateShipment(orderId: string, input: Partial<Pick<Shipment, "carrier" | "trackingNumber" | "status">>) { return this.patch<Shipment>(`/api/orders/${orderId}/shipment`, input); }
  requestShippingDocument(orderId: string) { return this.post<Shipment>(`/api/orders/${orderId}/shipping-document`); }

  getOverview(period: PeriodPreset) { return this.get<OverviewData>("/api/analytics/overview", { period }); }
  getAnalytics(filters: AnalyticsFilters) { return this.get<AnalyticsData>("/api/analytics", filters as unknown as Query); }
  exportAnalyticsCsv(filters: AnalyticsFilters) { return this.request<string>("GET", "/api/analytics/export.csv" + qs(filters as unknown as Query), undefined, { raw: true }); }
  getAccountingBook(year: number) { return this.get<AccountingBook>(`/api/accounting?year=${year}`); }
  exportAccountingCsv(year: number, kind: "recettes" | "achats") { return this.request<string>("GET", `/api/accounting/${kind}.csv?year=${year}`, undefined, { raw: true }); }

  listRules() { return this.get<AutomationRule[]>("/api/automations/rules"); }
  createRule(input: AutomationRuleCreate) { return this.post<AutomationRule>("/api/automations/rules", input); }
  updateRule(id: string, input: Partial<AutomationRuleCreate>) { return this.patch<AutomationRule>(`/api/automations/rules/${id}`, input); }
  deleteRule(id: string) { return this.del<void>(`/api/automations/rules/${id}`); }
  getAutomationState() { return this.get<AutomationState>("/api/automations/state"); }
  setGlobalPause(paused: boolean) { return this.post<AutomationState>("/api/automations/pause", { paused }); }
  botSummary() { return this.get<BotSummary>("/api/bot"); }
  responseStats() { return this.get<ResponseStats[]>("/api/bot/response-stats?days=30"); }
  stopBots() { return this.post<BotSummary>("/api/bot/stop", {}); }
  resumeBots() { return this.post<BotSummary>("/api/bot/resume", {}); }
  runRuleNow(id: string) { return this.post<{ evaluated: number; created: number; skipped: { reason: string; count: number }[] }>(`/api/automations/rules/${id}/run`); }
  listJobs(query: Partial<JobQuery>) { return this.get<Page<Job>>("/api/automations/jobs", query as Query); }
  approveJob(id: string) { return this.post<Job>(`/api/automations/jobs/${id}/approve`); }
  cancelJob(id: string) { return this.post<Job>(`/api/automations/jobs/${id}/cancel`); }
  retryJob(id: string) { return this.post<Job>(`/api/automations/jobs/${id}/retry`); }

  listSearches() { return this.get<RadarSearch[]>("/api/radar/searches"); }
  createSearch(input: RadarSearchCreate) { return this.post<RadarSearch>("/api/radar/searches", input); }
  updateSearch(id: string, input: Partial<RadarSearchCreate>) { return this.patch<RadarSearch>(`/api/radar/searches/${id}`, input); }
  deleteSearch(id: string) { return this.del<void>(`/api/radar/searches/${id}`); }
  runSearch(id: string) { return this.post<RadarRunResult>(`/api/radar/searches/${id}/run`); }
  listOpportunities(query: { searchId?: string; status?: Opportunity["status"] }) { return this.get<Opportunity[]>("/api/radar/opportunities", query); }
  async getOpportunity(id: string): Promise<OpportunityDetail> {
    const o = await this.get<Opportunity & Partial<Pick<OpportunityDetail, "search" | "purchase" | "itemUrl">>>(`/api/radar/opportunities/${encodeURIComponent(id)}`);
    return { ...o, search: o.search ?? null, purchase: o.purchase ?? null, itemUrl: o.itemUrl ?? null };
  }
  setOpportunityStatus(id: string, status: Opportunity["status"]) { return this.post<Opportunity>(`/api/radar/opportunities/${id}/status`, { status }); }
  radarMetrics(days?: number) { return this.get<RadarMetricsView>("/api/radar/metrics", { days }); }
  updateRadarSettings(input: RadarSettingsUpdate) { return this.patch<RadarSettingsResult>("/api/radar/settings", input); }

  instantBuy(opportunityId: string) { return this.post<PurchaseRequest>(`/api/radar/opportunities/${opportunityId}/instant-buy`, {}); }
  quickBuy(opportunityId: string, opts: { paidCents?: number | null } = {}) { return this.post<PurchaseRequest>(`/api/radar/opportunities/${opportunityId}/buy`, typeof opts.paidCents === "number" ? { paidCents: opts.paidCents } : {}); }
  runAutoBuy() { return this.post<AutoBuyRunResult>("/api/purchases/auto-run"); }
  /** Lu sans confiance : tout verrou absent de la réponse est affiché fermé. */
  async autoBuyStatus(): Promise<AutoBuyStatus> {
    return normalizeAutoBuyStatus(await this.get<unknown>("/api/radar/auto/status"), autoBuySettings.parse({}));
  }
  /** 202 `{ queued, purchase }` : la relecture est en file dans le worker ; sinon la demande à jour. */
  async resumePurchase(id: string): Promise<ResumeResult> {
    const r = await this.post<PurchaseRequest | { queued: true; purchase: PurchaseRequest }>(`/api/purchases/${encodeURIComponent(id)}/resume`);
    return "queued" in r && r.queued ? { purchase: r.purchase, queued: true } : { purchase: r as PurchaseRequest, queued: false };
  }

  // Notifications de la PWA : seule la clé PUBLIQUE VAPID transite ; l'abonnement de l'appareil est envoyé une fois.
  async pushConfig(): Promise<PushConfig> {
    return normalizePushConfig(await this.get<unknown>("/api/push/config"));
  }
  listPushSubscriptions() { return this.get<PushSubscriptionView[]>("/api/push/subscriptions"); }
  subscribePush(input: PushSubscriptionInput) { return this.post<PushSubscriptionView>("/api/push/subscriptions", input); }
  unsubscribePush(endpoint: string) { return this.request<{ removed: boolean }>("DELETE", "/api/push/subscriptions", { endpoint }); }
  removePushSubscription(id: string) { return this.request<{ removed: boolean }>("DELETE", `/api/push/subscriptions/${encodeURIComponent(id)}`); }
  testPush() { return this.post<PushTestResult>("/api/push/test"); }
  /** Générateur (POST /api/studio/generate) ; avec `prepId`, à partir d'une préparation validée. */
  generateListing(input: ListingGenerationInput | StudioGenerateFromPrepInput) { return this.backgroundTask<StudioDraft>("/api/studio/generate", input); }
  // Studio façon Kavis (apps/api/src/routes/studio.ts) : les indices du simulateur ne quittent jamais le navigateur.
  prepareStudio(input: StudioPrepareRequest, _opts?: StudioPrepareOptions) { return this.backgroundTask<StudioPrepResultView>("/api/studio/prepare", input); }

  /**
   * Tâche longue de l'IA (Studio) : lancée en arrière-plan, puis résultat demandé toutes les 2 s (10 min au plus).
   * Le relais de Netlify coupe une requête au bout d'environ 26 s ; ainsi aucune requête ne dure plus de quelques secondes.
   */
  private async backgroundTask<T>(path: string, input: unknown, tasksPath = "/api/studio/tasks", live?: { onPartial: (text: string) => void; pollMs: number }): Promise<T> {
    const started = await this.post<{ taskId?: string; status?: string } | T>(`${path}?background=1`, input);
    const taskId = started && typeof started === "object" && "taskId" in started && typeof started.taskId === "string" && (started as { status?: string }).status === "running" ? started.taskId : null;
    if (!taskId) return started as T;
    const until = Date.now() + BACKGROUND_TASK_MAX_MS;
    let lastPartial = "";
    let networkFailures = 0;
    for (;;) {
      await new Promise((r) => setTimeout(r, live?.pollMs ?? BACKGROUND_TASK_POLL_MS));
      let state: { status: "running"; partial?: string } | { status: "done"; result: T };
      try {
        state = await this.get<{ status: "running"; partial?: string } | { status: "done"; result: T }>(`${tasksPath}/${encodeURIComponent(taskId)}`);
        networkFailures = 0;
      } catch (e) {
        // Serveur momentanément injoignable pendant la lecture (déjà relancée 2 fois par `get`) : la tâche continue
        // côté serveur, on repasse au tour suivant (3 tours de suite au plus) avant d'afficher l'erreur.
        if (e instanceof DataError && e.code === "unavailable" && ++networkFailures <= 3) continue;
        throw e;
      }
      if (state.status === "done") return state.result;
      if (live && state.partial && state.partial !== lastPartial) {
        lastPartial = state.partial;
        live.onPartial(state.partial);
      }
      if (Date.now() > until) throw new DataError("timeout", "La génération prend trop de temps. Réessayez dans un instant.", 0);
    }
  }
  getStudioPrep(prepId: string) { return this.get<StudioPrepView>(`/api/studio/preps/${encodeURIComponent(prepId)}`); }
  validateStudioPrep(prepId: string, answers: StudioPrepAnswersInput) { return this.post<ValidatePrepResultView>(`/api/studio/preps/${encodeURIComponent(prepId)}/validate`, answers); }
  /**
   * Photos portées (GET /api/studio/worn) : demandes, quota du mois, dépassement (réglage serveur, prix
   * proposé), fenêtre de nuit et fournisseur. « Facturable » se lit sur l'abonnement (carte enregistrée,
   * en cours, non résilié), comme le serveur le vérifie au moment de la demande.
   */
  async wornPhotos(): Promise<WornPhotosView> {
    const [r, sub] = await Promise.all([this.get<ApiWornPhotos>("/api/studio/worn"), this.getSubscription().catch(() => null)]);
    return { jobs: r.jobs, status: wornStatusFromApi(r, sub) };
  }
  /**
   * Envoi d'une photo réduite au stockage de l'organisation (docs/STOCKAGE.md) : URL signée par l'API
   * (sorte « studio-photo », type et taille imposés), PUT direct vers le stockage, puis la clé seule.
   */
  async uploadStudioPhoto(photo: GeneratorPhoto): Promise<StoredStudioPhoto> {
    const comma = photo.url.indexOf(",");
    const contentType = photo.url.slice(5, photo.url.indexOf(";")) || "image/jpeg";
    const bin = atob(photo.url.slice(comma + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const presign = await this.post<{ key: string; uploadUrl: string; method: string; headers: Record<string, string>; readUrl: string | null }>("/api/uploads/presign", { kind: "studio-photo", contentType, size: bytes.length });
    let res: Response;
    try {
      // En-têtes renvoyés tels quels : Content-Type et Content-Length font partie de la signature.
      const headers = Object.fromEntries(Object.entries(presign.headers ?? {}).filter(([k]) => k.toLowerCase() !== "content-length"));
      res = await fetch(presign.uploadUrl, { method: presign.method || "PUT", headers, body: new Blob([bytes], { type: contentType }) });
    } catch (e) {
      throw new DataError("network", "Impossible d'envoyer la photo au stockage. Vérifiez votre connexion.", 0, e);
    }
    if (!res.ok) throw new DataError("upload_failed", res.status === 413 || res.status === 400 ? "La photo a été refusée par le stockage (trop lourde ou illisible) : choisissez une autre photo." : "L'envoi de la photo n'a pas abouti : réessayez dans un instant.", res.status);
    return { key: presign.key, readUrl: presign.readUrl ?? null };
  }
  deleteStudioPhoto(key: string) { return this.del<{ deleted: true; key: string }>(`/api/uploads/object?key=${encodeURIComponent(key)}`); }
  listStudioDrops() { return this.get<StudioDrop[]>("/api/studio/drops"); }
  learnStudioRules() { return this.post<LearnedStudioRules>("/api/studio/rules/learn"); }
  async createStudioDrop(input: { title: string; note?: string | null; photos: GeneratorPhoto[] }): Promise<StudioDrop> {
    const keys: string[] = [];
    try {
      // Une photo à la fois : sur un téléphone en 4G, plusieurs envois simultanés échouent plus souvent.
      for (const p of input.photos) keys.push((await this.uploadStudioPhoto(p)).key);
      return await this.post<StudioDrop>("/api/studio/drops", { title: input.title, note: input.note ?? null, keys });
    } catch (e) {
      // Rien ne reste dans le stockage pour un lot qui n'a pas été créé.
      await Promise.all(keys.map((k) => this.deleteStudioPhoto(k).catch(() => undefined)));
      throw e;
    }
  }
  openStudioDrop(id: string) { return this.post<StudioDrop>(`/api/studio/drops/${encodeURIComponent(id)}/open`); }
  deleteStudioDrop(id: string) { return this.del<{ deleted: true; photosDeleted: number }>(`/api/studio/drops/${encodeURIComponent(id)}`); }
  async studioDropPhotoUrl(key: string): Promise<string> { return (await this.get<{ url: string }>(`/api/uploads/read?key=${encodeURIComponent(key)}`)).url; }
  requestWornPhoto(input: WornPhotoRequestInput) { return this.post<WornPhotoView>("/api/studio/worn", input); }
  cancelWornPhoto(id: string) { return this.del<{ cancelled: true; id: string }>(`/api/studio/worn/${encodeURIComponent(id)}`); }
  getDressing(query: DressingQuery) { return this.get<DressingData>("/api/dressing", query as Query); }
  republishItem(id: string, variantId: string) { return this.post<InventoryItem>(`/api/items/${id}/republish`, { variantId }); }
  getStockAutopilot() { return this.get<StockAutopilotOverview>("/api/stock-autopilot"); }
  updateStockAutopilot(input: StockAutopilotUpdate) { return this.patch<StockAutopilotOverview>("/api/stock-autopilot", input); }
  stockJournal(query: StockEventQuery) { return this.get<Page<StockEvent>>("/api/stock-autopilot/events", query as Query); }
  runStockAutopilot() { return this.post<StockRunSummary>("/api/stock-autopilot/run", {}); }
  getMarketInsights(query: MarketQuery) { return this.get<MarketData>("/api/market/insights", query as Query); }
  // Selio Track (/api/track/*) : statistiques seulement ; la photo d'une recherche n'est jamais conservée.
  trackFilters() { return this.get<TrackFilter[]>("/api/track/filters"); }
  createTrackFilter(input: TrackFilterCreate) { return this.post<TrackFilter>("/api/track/filters", input); }
  updateTrackFilter(id: string, input: TrackFilterUpdate) { return this.patch<TrackFilter>(`/api/track/filters/${encodeURIComponent(id)}`, input); }
  deleteTrackFilter(id: string) { return this.del<void>(`/api/track/filters/${encodeURIComponent(id)}`); }
  trackTrends(filterId: string, days?: number) { return this.get<TrackTrendsView>(`/api/track/filters/${encodeURIComponent(filterId)}/trends`, { days }); }
  trackScans() { return this.get<TrackScan[]>("/api/track/scans"); }
  runNicheScan(input: TrackScanInput) { return this.post<TrackScan>("/api/track/scans", input); }
  trackPhotoSearches() { return this.get<TrackPhotoSearch[]>("/api/track/photo-search"); }
  trackPhotoSearch(input: TrackPhotoSearchInput) { return this.post<TrackPhotoSearch>("/api/track/photo-search", input); }
  trackSalesFeed() { return this.get<TrackSalesFeed>("/api/track/sales-feed"); }
  /**
   * Utilisation de Track (GET /api/track/usage) : compteurs du mois, historique, source des lectures. Sans
   * Track dans l'offre, l'API répond 402 : la vue « indisponible » est construite depuis l'abonnement.
   */
  async trackUsage(): Promise<TrackUsageView> {
    try {
      const u = await this.get<ApiTrackUsage>("/api/track/usage");
      const sub = await this.planQuotas();
      return {
        ...buildTrackUsage({ period: u.period, track: { filtersFollowed: u.counters.filtersFollowed, scans: u.counters.scans, photoSearches: u.counters.photoSearches } }, sub, u.counters.filtersFollowed.used),
        historyMonths: u.historyMonths, source: u.source, sourceLabel: u.sourceLabel, notices: u.notices, history: u.history,
      };
    } catch (e) {
      if (!(e instanceof DataError) || e.status !== 402) throw e;
      const [usage, sub] = await Promise.all([this.getUsage(), this.planQuotas()]);
      return buildTrackUsage(usage, sub, 0);
    }
  }
  trackFilterAlerts(filterId: string) { return this.get<TrackFilterAlerts>(`/api/track/filters/${encodeURIComponent(filterId)}/alerts`); }
  updateTrackFilterAlerts(filterId: string, rules: TrackAlertRulesInput) { return this.request<TrackFilterAlerts>("PUT", `/api/track/filters/${encodeURIComponent(filterId)}/alerts`, rules); }
  // Selio Track dans l'administration (/api/admin/track/*) : lecture pour tout opérateur, pause et reprise « tech ».
  adminTrack() { return this.get<TrackAdminStatus>("/api/admin/track"); }
  adminPauseTrack(input: TrackManualPauseInput) { return this.post<TrackAdminStatus>("/api/admin/track/pause", input); }
  adminResumeTrack() { return this.post<TrackAdminStatus>("/api/admin/track/resume", {}); }
  // Estimation des prix (/api/pricing/*) : le prix est décidé par l'estimation, mon IA perso l'explique seulement.
  estimatePrice(input: PriceEstimateInput) { return this.post<PriceEstimate>("/api/pricing/estimate", input); }
  pricingModelStatus() { return this.get<PricingModelView>("/api/pricing/model"); }
  listPurchaseRequests() { return this.get<(PurchaseRequest & { opportunity: Opportunity | null })[]>("/api/purchases"); }
  createPurchaseRequest(input: { opportunityId: string; maxPriceCents: number; budgetCents: number }) { return this.post<PurchaseRequest>("/api/purchases", input); }
  confirmPurchaseRequest(id: string) { return this.post<PurchaseRequest>(`/api/purchases/${id}/confirm`); }
  cancelPurchaseRequest(id: string) { return this.post<PurchaseRequest>(`/api/purchases/${id}/cancel`); }

  describeConnectors() { return this.get<ConnectorDescriptor[]>("/api/connectors"); }
  listConnections() { return this.get<MarketplaceConnection[]>("/api/connections"); }
  createConnection(input: ConnectionCreate) { return this.post<MarketplaceConnection>("/api/connections", input); }
  updateConnection(id: string, input: ConnectionUpdate) { return this.patch<MarketplaceConnection>(`/api/connections/${id}`, input); }
  getConnectionStats() { return this.get<AccountStats[]>("/api/connections/stats"); }
  getAccountsHealth() { return this.get<AccountHealthView[]>("/api/connections/health"); }
  testConnection(id: string) { return this.post<ConnectionTestResult>(`/api/connections/${id}/test`); }
  syncConnection(id: string) { return this.post<{ conversations: number; items: number; orders: number; simulated: boolean }>(`/api/connections/${id}/sync`); }
  disconnectConnection(id: string) { return this.post<MarketplaceConnection>(`/api/connections/${id}/disconnect`); }
  deleteConnection(id: string) { return this.del<void>(`/api/connections/${id}`); }
  listItemListings(itemId: string) { return this.get<ItemListing[]>(`/api/items/${itemId}/listings`); }
  addItemListing(itemId: string, input: ItemListingCreate) { return this.post<ItemListing>(`/api/items/${itemId}/listings`, input); }
  updateItemListing(id: string, input: ItemListingUpdate) { return this.patch<ItemListing>(`/api/item-listings/${id}`, input); }
  deleteItemListing(id: string) { return this.del<void>(`/api/item-listings/${id}`); }
  markSoldOn(itemId: string, input: MarkSoldOnInput) { return this.post<MarkSoldOnResult>(`/api/items/${itemId}/sold-on`, input); }
  getItemChannels(itemIds: string[]) { return itemIds.length ? this.get<ItemChannelsMap>(`/api/item-listings/channels?ids=${encodeURIComponent(itemIds.slice(0, 200).join(","))}`) : Promise.resolve({}); }
  getListingCounts() { return this.get<ConnectionListingCount[]>("/api/item-listings/counts"); }
  getStockSync() { return this.get<StockSyncOverview>("/api/stock-sync"); }
  dispatchStockSync() { return this.post<{ examined: number; queuedCloud: number; apiDone: number; apiFailed: number; manual: number }>("/api/stock-sync/dispatch"); }
  etsyAuthorize(connectionId: string) { return this.post<{ url: string }>(`/api/connections/${connectionId}/etsy/authorize`); }

  listExtensionTokens() { return this.get<ExtensionToken[]>("/api/extension-tokens"); }
  createExtensionToken(input: { label: string }) { return this.post<{ token: ExtensionToken; secret: string }>("/api/extension-tokens", input); }
  revokeExtensionToken(id: string) { return this.del<void>(`/api/extension-tokens/${id}`); }
  createMcpToken(input: { label: string }) { return this.post<{ token: ExtensionToken; secret: string }>("/api/mcp-tokens", input); }
  issueExtensionPairingToken() { return this.post<{ secret: string; tokenId: string; expiresAt: string }>("/api/extension-tokens/auto", {}); }

  getAiStatus() { return this.get<AiStatus>("/api/ai/status"); }
  listAiRequests() { return this.get<AiRequest[]>("/api/ai/requests"); }
  getAiHealth(windowDays?: number) { return this.get<AiHealthData>("/api/ai/stats", { days: windowDays }); }

  /** Capacités du serveur ; un serveur pas encore à jour (route inconnue, 404) donne les capacités prudentes. */
  async getCapabilities(): Promise<ServerCapabilities> {
    try {
      return await this.get<ServerCapabilities>("/api/capabilities");
    } catch (err) {
      if (err instanceof DataError && err.status === 404) return LEGACY_SERVER_CAPABILITIES;
      throw err;
    }
  }
  getSubscription() { return this.get<Subscription>("/api/billing/subscription"); }
  /**
   * Offre et quotas seulement (GET /api/org/plan, ouvert à tout membre, sans donnée de paiement) : l'abonnement
   * complet est réservé aux rôles qui voient les finances (403 « finances_forbidden » pour l'exécuteur).
   */
  private planQuotas() { return this.getOrgPlan(); }
  getOrgPlan() { return this.get<OrgPlan>("/api/org/plan"); }
  getUsage() { return this.get<UsageSummary>("/api/billing/usage"); }
  previewCheckout(plan: PaidPlan, opts: { cycle?: BillingCycle } = {}) { return this.get<CheckoutPreview>("/api/billing/checkout/preview", { plan, cycle: opts.cycle ?? "monthly" }); }
  startCheckout(plan: PaidPlan, opts: { cycle?: BillingCycle } = {}) { return this.post<CheckoutOutcome>("/api/billing/checkout", { plan, cycle: opts.cycle ?? "monthly" }); }
  startCardUpdate() { return this.post<CheckoutOutcome>("/api/billing/card"); }
  cancelSubscription() { return this.post<Subscription>("/api/billing/cancel"); }
  reactivateSubscription() { return this.post<Subscription>("/api/billing/reactivate"); }
  changePlan(plan: PaidPlan) { return this.post<Subscription>("/api/billing/plan", { plan }); }
  listInvoices() { return this.get<Invoice[]>("/api/billing/invoices"); }
  getInvoice(id: string) { return this.get<InvoiceView>(`/api/billing/invoices/${encodeURIComponent(id)}`); }
  listUsageEvents(limit = 50) { return this.get<UsageEvent[]>("/api/billing/usage-events", { limit }); }

  listAuditLogs(limit = 100) { return this.get<AuditLog[]>("/api/audit", { limit }); }
  changePassword(input: { current: string; next: string }) { return this.post<void>("/api/auth/password", input); }
  async exportAllData() {
    const text = await this.request<string>("GET", "/api/data/export", undefined, { raw: true });
    return new Blob([text], { type: "application/json" });
  }
  deleteOrganization(confirmName: string) { return this.request<void>("DELETE", "/api/org", { confirmName }); }
  getServiceStatus() { return this.get<ServiceStatus[]>("/api/status"); }

  getAdminOverview() { return this.get<AdminOverview>("/api/admin/overview"); }
  getAdminUsage() { return this.get<AdminUsageReport>("/api/admin/usage"); }
  adminSetPlan(orgId: string, plan: Plan) { return this.post<void>(`/api/admin/orgs/${orgId}/plan`, { plan }); }
  adminListAudit(limit = 100) { return this.get<AuditLog[]>("/api/admin/audit", { limit }); }
  // Selio Admin : croissance et comptes
  getAdminGrowth() { return this.get<AdminGrowth>("/api/admin/growth"); }
  adminListAccounts(query: AdminAccountsQuery = {}) { return this.get<AdminAccountRow[]>("/api/admin/accounts", { ...query }); }
  adminGetAccount(orgId: string) { return this.get<AdminAccountDetail>(`/api/admin/accounts/${encodeURIComponent(orgId)}`); }
  adminQualifyAccount(orgId: string, input: AdminQualificationInput) { return this.post<AdminAccountDetail>(`/api/admin/accounts/${encodeURIComponent(orgId)}/qualification`, input); }
  adminSetAccountNote(orgId: string, note: string) { return this.post<AdminAccountDetail>(`/api/admin/accounts/${encodeURIComponent(orgId)}/note`, { note }); }
  adminGrantAccess(orgId: string, input: AdminGrantInput) { return this.post<AdminAccountDetail>(`/api/admin/accounts/${encodeURIComponent(orgId)}/grant`, input); }
  adminRevokeAccess(orgId: string) { return this.del<AdminAccountDetail>(`/api/admin/accounts/${encodeURIComponent(orgId)}/grant`); }
  adminExtendTrial(orgId: string, days: number) { return this.post<AdminAccountDetail>(`/api/admin/accounts/${encodeURIComponent(orgId)}/extend-trial`, { days }); }
  adminAddToMyOrg(orgId: string, input: AdminAddToMyOrgInput) { return this.post<AdminAccountDetail>(`/api/admin/accounts/${encodeURIComponent(orgId)}/add-to-my-org`, input); }
  /** GET /api/health/details (opérateurs seulement) : santé, files, cibles supervisées, dernières vérifications. */
  getHealthDetails() { return this.get<HealthDetailsView>("/api/health/details", { perTarget: 20 }); }
  adminListOffers() { return this.get<CommercialOffer[]>("/api/admin/offers"); }
  adminCreateOffer(input: OfferInput) { return this.post<CommercialOffer>("/api/admin/offers", input); }
  adminUpdateOffer(id: string, input: OfferUpdate) { return this.patch<CommercialOffer>(`/api/admin/offers/${encodeURIComponent(id)}`, input); }
  adminGetPaymentMethods() { return this.get<PaymentMethodSettings>("/api/admin/payment-methods"); }
  adminUpdatePaymentMethods(enabled: PaymentMethodKey[]) { return this.patch<PaymentMethodSettings>("/api/admin/payment-methods", { enabled }); }
  adminDeleteOffer(id: string) { return this.del<OfferDeleteResult>(`/api/admin/offers/${encodeURIComponent(id)}`); }

  // Selio Agent est en aperçu : aucune donnée serveur, rien n'est enregistré sur le compte.
  async getWhiteLabel(): Promise<WhiteLabel | null> {
    return null;
  }
  async saveWhiteLabel(input: WhiteLabelInput): Promise<WhiteLabel> {
    void input;
    throw new DataError("preview_only", "Selio Agent est en aperçu : la marque blanche n'est pas encore enregistrée sur votre compte.", 501);
  }

  // Selio Cloud (/api/cloud/*). La session Vinted ne transite jamais ici : seulement « une session existe » et sa date.
  cloudAvailability() { return this.get<CloudAvailabilityView>("/api/cloud/availability"); }
  cloudConsent() { return this.get<CloudConsentView>("/api/cloud/consent"); }
  acceptCloudConsent(input: { version: string; accepted: true }) { return this.post<CloudConsentView>("/api/cloud/consent", input); }
  cloudAccounts() { return this.get<CloudAccountView[]>("/api/cloud/accounts"); }
  enableCloudAccount(connectionId: string) { return this.post<CloudAccount>("/api/cloud/accounts", { connectionId }); }
  pauseCloudAccount(id: string) { return this.post<CloudAccount>(`/api/cloud/accounts/${encodeURIComponent(id)}/pause`); }
  resumeCloudAccount(id: string, opts: { acknowledge?: boolean } = {}) { return this.post<CloudAccount>(`/api/cloud/accounts/${encodeURIComponent(id)}/resume`, { acknowledge: opts.acknowledge === true }); }
  stopCloudAccount(id: string) { return this.post<CloudAccount>(`/api/cloud/accounts/${encodeURIComponent(id)}/stop`); }
  deleteCloudSession(id: string) { return this.del<CloudAccount>(`/api/cloud/accounts/${encodeURIComponent(id)}/session`); }
  updateCloudSettings(id: string, input: { levels: CloudActionLevel[] }) { return this.patch<CloudAccount>(`/api/cloud/accounts/${encodeURIComponent(id)}/settings`, input); }
  cloudJournal(filters: CloudJournalFilters) { return this.get<Page<CloudAction>>("/api/cloud/journal", filters as Query); }
  exportCloudJournalCsv(filters: CloudJournalFilters) { return this.request<string>("GET", "/api/cloud/journal.csv" + qs({ kind: filters.kind, status: filters.status, accountId: filters.accountId }), undefined, { raw: true }); }
  async startCloudLogin(accountId: string): Promise<CloudLoginStart> {
    const t = await this.post<CloudLoginTicket>(`/api/cloud/accounts/${encodeURIComponent(accountId)}/login`);
    const href = typeof window !== "undefined" ? window.location.href : "http://localhost/";
    // Le relais /api/* de Netlify ne transporte pas les WebSockets : adresse directe de l'API si elle est configurée.
    return { ...t, socketUrl: loginSocketUrl(cloudWsBaseUrl || this.baseUrl, t.loginSessionId, t.ticket, href), simulated: false };
  }
  cancelCloudLogin(loginSessionId: string) { return this.post<void>(`/api/cloud/login/${encodeURIComponent(loginSessionId)}/cancel`); }
  async completeSimulatedCloudLogin(): Promise<CloudAccount> {
    throw new DataError("demo_only", "La connexion simulée n'existe qu'en démonstration : sur votre compte, connectez-vous dans la fenêtre sécurisée.", 409);
  }

  // Négociation avancée (§5.12) : la mesure est datée et marquée « measured » par le serveur, jamais par le navigateur.
  recordVintedLimits(input: VintedLimitsMeasurementInput) { return this.post<VintedLimits>("/api/org/vinted-limits", input); }
  getVintedLimits() { return this.get<VintedLimitsView>("/api/negotiation/limits"); }
  // Migration (§5.13) : le navigateur n'envoie que ce que le client colle, photographie ou importe ; l'API appelle mon IA perso.
  convertMigration(input: MigrationConvertInput) { return this.post<MigrationConversion>("/api/migration/convert", input); }
  importMigrationFile(input: MigrationFileInput) { return this.post<MigrationConversion>("/api/migration/file", input); }
  applyMigration(input: MigrationApplyInput) { return this.post<MigrationApplyView>("/api/migration/apply", input); }
  // Archive ZIP : décompressée par le serveur, en mémoire, dans des limites strictes.
  importMigrationZip(input: MigrationZipInput) { return this.post<MigrationZipView>("/api/migration/zip", input); }
  async exportFilters(scope: FiltersExportScope, format: FiltersExportFormat) {
    const content = await this.request<string>("GET", "/api/filters/export" + qs({ scope, format }), undefined, { raw: true });
    const name = scope === "bot" ? "selio-bot-recherches" : scope === "track" ? "selio-track-filtres" : "selio-filtres";
    return { fileName: `${name}-${new Date().toISOString().slice(0, 10)}.${format}`, content, contentType: format === "csv" ? "text/csv;charset=utf-8" : "application/json;charset=utf-8" };
  }
  previewFiltersImport(input: FiltersImportInput) { return this.post<FiltersImportPreview>("/api/filters/import/preview", input); }
  importFilters(input: FiltersImportInput) { return this.post<FiltersImportResult>("/api/filters/import", input); }
  bulkSearches(input: FiltersBulkInput) { return this.post<FiltersBulkResult>("/api/radar/searches/bulk", input); }
  bulkTrackFilters(input: FiltersBulkInput) { return this.post<FiltersBulkResult>("/api/track/filters/bulk", input); }
  // Fonctions « que Bleam n'a pas » (§5.14)
  suggestBundles() { return this.get<BundleSuggestionView[]>("/api/items/bundles"); }
  getEndToEndMargins(period: PeriodPreset) { return this.get<EndToEndMarginsView>("/api/analytics/margins", { period }); }
  getDeclarationThresholds() { return this.get<DeclarationThresholdsView>("/api/analytics/thresholds"); }

  async resetDemo() {
    throw new DataError("conflict", "La réinitialisation n'existe qu'en mode démonstration.", 409);
  }

  /** Avec `onPartial`, la réponse est lue toutes les 0,6 s pendant qu'elle s'écrit (texte déjà produit par l'IA). */
  askHelp(question: string, onPartial?: (text: string) => void) {
    return this.backgroundTask<HelpAnswer>("/api/help/ask", { question }, "/api/help/tasks", onPartial ? { onPartial, pollMs: HELP_LIVE_POLL_MS } : undefined);
  }
  /**
   * Recherche sur internet : clé Groq sur le serveur (« api ») ou sur Netlify (« netlify » : fonction /fn/web-search,
   * la clé ne quitte jamais Netlify).
   */
  private webVia: "api" | "netlify" = "api";
  async webSearch(question: string) {
    if (this.webVia === "netlify") return this.post<WebSearchAnswer>("/fn/web-search", { question });
    return this.backgroundTask<WebSearchAnswer>("/api/help/web", { question }, "/api/help/tasks");
  }
  async webSearchStatus() {
    const s = await this.get<{ enabled: boolean; via?: "api" | "netlify"; remaining: number; limit: number }>("/api/help/web/status");
    this.webVia = s.via ?? "api";
    if (this.webVia === "netlify") {
      const fn = await this.get<{ configured: boolean }>("/fn/web-search").catch(() => ({ configured: false }));
      return { enabled: fn.configured, remaining: s.remaining, limit: s.limit };
    }
    return { enabled: s.enabled, remaining: s.remaining, limit: s.limit };
  }
  requestAdvisor(input: AdvisorRequestInput) { return this.post<AdvisorRequestResult>("/api/help/advisor", input); }
  adminListAdvisorRequests(opts: { open?: boolean } = {}) { return this.get<AdvisorRequest[]>(`/api/admin/advisor-requests${opts.open ? "?open=1" : ""}`); }
  adminSetAdvisorHandled(id: string, handled: boolean) { return this.patch<AdvisorRequest>(`/api/admin/advisor-requests/${encodeURIComponent(id)}`, { handled }); }
  adminRealTestsOverview() { return this.get<RealTestsOverview>("/api/admin/real-tests"); }
  adminRealTestsClientAccounts(q: string) { return this.get<RealTestsOverview["accounts"]>(`/api/admin/real-tests/client-accounts?q=${encodeURIComponent(q)}`); }
  adminRealTestRun(id: string) { return this.get<RealTestRunView>(`/api/admin/real-tests/${encodeURIComponent(id)}`); }
  adminLaunchRealTests(input: RealTestsLaunchInput) { return this.post<RealTestRunView>("/api/admin/real-tests", input); }
  adminCancelRealTests(id: string) { return this.post<RealTestRunView>(`/api/admin/real-tests/${encodeURIComponent(id)}/cancel`, {}); }
}
