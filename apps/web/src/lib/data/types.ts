import type { AccountingBook, StockAutopilotOverview, StockAutopilotUpdate, StockEvent, StockEventQuery, StockRunSummary } from "@selio/contracts";
import type { AccountHealthView, StockArticleType } from "@selio/contracts";
import type { AdminAddToMyOrgInput, BetaStatus, CheckoutPreview, InviteOutcome, ServerCapabilities, SignupCodeCheck } from "@selio/contracts";
import type {
  AiRequest, AiStatus, AuditLog, ListingDraft, ListingGenerationInput, AutomationRule, AutomationRuleCreate, BulkItemAction, ConnectionCreate, ConnectionTestResult, ConnectionUpdate, Conversation, ConversationQuery, Customer, CustomerCreate, CustomerQuery, CustomerUpdate, ExtensionToken, InventoryEvent, InventoryItem, InventoryItemCreate, InventoryItemUpdate, InventoryQuery, Job, JobQuery, MarketplaceConnection, Membership, Message, Opportunity, Order, OrderCreate, OrderQuery, OrderStatus, Organization, OrgSettings, Page, Plan, PurchaseRequest, RadarSearch, RadarSearchCreate, Role, Shipment, Subscription, UsageEvent, User,
} from "@selio/contracts";
import type { WhiteLabel, WhiteLabelInput } from "@selio/contracts";
import type { ActivityPage, ActivityQuery, ItemSummary, UserPreferences, UserPreferencesUpdate } from "@selio/contracts";
import type { ConnectorDescriptor } from "@selio/connectors";
import type { ReplySuggestion } from "@selio/contracts";
import type { BillingCycle, CheckoutResult, Invoice, InvoiceView, PaidPlan, SubsidiaryUsage, TrialDays, UsageCounter } from "@selio/contracts";
import type { WebSearchAnswer } from "@selio/contracts";
import type { AdvisorRequest, AdvisorRequestInput, AdvisorRequestResult, HelpAnswer } from "@selio/contracts";
import type { RealTestRunView, RealTestsLaunchInput, RealTestsOverview } from "@selio/contracts";
import type { ConnectionListingCount, InventoryItem as StockItem, ItemChannelsMap, ItemListing, ItemListingCreate, ItemListingUpdate, MarkSoldOnInput, StockSyncOverview } from "@selio/contracts";

/** Résultat de « Vendu sur … » : article vendu et annonces passées « à retirer » ailleurs. */
export interface MarkSoldOnResult {
  item: StockItem;
  sync: { event: { id: string } | null; removals: { cloud: number; api: number; manual: number }; doubleSale: boolean };
}
import type { BotSummary, ResponseStats } from "@selio/contracts";
import type { CloudAccount, CloudAction, CloudActionKind, CloudActionLevel, CloudActionStatus, CloudAvailability, CloudConsentView, CloudLoginTicket } from "@selio/contracts";
import type { AutoBuySettings, PushSubscriptionInput, PushSubscriptionView, RadarAlertPayload, RadarMetrics, RadarReadOutcome, RadarSettings, RadarSettingsUpdate, RadarSourceKind } from "@selio/contracts";
import type { GarmentKind, GeneratorPhoto, ItemCategory, LabelFieldName, MeasurementName, NamedMeasurementField, PhotoRole, PhotoRoleSource, SellerQuestion, StudioDrop, StudioFields, StudioPrep, StudioPrepArticle, StudioSellerHints, WornPhotoJob } from "@selio/contracts";
import type { StudioSimulatorHints } from "@selio/ai";
import type { TrackAdminStatus, TrackAlertRulesInput, TrackFilterAlerts, TrackManualPauseInput } from "@selio/contracts";
import type { PriceEstimate, PriceEstimateInput, PriceModelStatus, TrackSource, TrackBrandShare, TrackFilter, TrackFilterCreate, TrackFilterUpdate, TrackPhotoSearch, TrackPhotoSearchInput, TrackSalesFeed, TrackScan, TrackScanInput, TrackTrends } from "@selio/contracts";
import type { AccountStats, AiHealthSummary, BreakdownRow, DashboardData, DressingSummary, ListingPerformance, MarketInsights, NegotiationResult, PeriodPreset, RepublicationPlan, SalesKpis, SeriesPoint, StockKpis, variantLeaderboard } from "@selio/domain";

import type { BundleSuggestion, MarginsByPeriod, MarginTotals, ThresholdStatus } from "@selio/domain";
import type { Photo, ReferralOverview } from "@selio/contracts";
import type { AdminAccountDetail, AdminAccountRow, AdminAccountsQuery, AdminGrantInput, AdminGrowth, AdminQualificationInput, OperatorRole } from "@selio/contracts";
import type { CommercialOffer, OfferInput, OfferRedemption, OfferUpdate, PaymentMethodKey, PaymentMethodSettings, PromoCheckResult, PublicOffer } from "@selio/contracts";
import type { MigrationApplyInput, MigrationConvertInput, MigrationFileInput, MigrationMapping, RuleKind, VintedLimits, VintedLimitsMeasurementInput } from "@selio/contracts";
import type { FiltersBulkInput, FiltersBulkResult, FiltersExportFormat, FiltersExportScope, FiltersImportInput, FiltersImportPreview, FiltersImportResult, MigrationZipFileReport, MigrationZipInput } from "@selio/contracts";

export type VariantLeaderboardRow = ReturnType<typeof variantLeaderboard>[number];

export type Mode = "demo" | "connected";

/**
 * Offre de l'organisation telle que tout membre la voit (GET /api/org/plan) : plan, quotas et état, SANS
 * aucune donnée de paiement. Sert à l'accès aux filiales du hub (spaces/access.ts).
 */
export interface OrgPlan {
  plan: Plan;
  planLabel: string;
  status: Subscription["status"];
  trial: boolean;
  quotas: Subscription["quotas"];
}

/**
 * Résultat du démarrage de paiement côté application : identique à `CheckoutResult` de l'API, sauf
 * que la démonstration peut le marquer `simulated` (aucun formulaire ouvert, succès immédiat).
 */
export type CheckoutOutcome = Omit<CheckoutResult, "simulated"> & { simulated: boolean };

/** Brouillon d'annonce du générateur : les champs de l'annonce seulement (POST /api/studio/drafts). */
export interface StudioDraftInput {
  title: string;
  description?: string;
  brand?: string | null;
  size?: string | null;
  category?: string;
  condition?: string;
  listedPriceCents?: number | null;
  photos?: { id?: string; url: string; alt?: string }[];
  attributes?: Record<string, unknown>;
}

export interface Session {
  mode: Mode;
  user: User;
  org: Organization;
  role: Role;
  memberships: (Membership & { orgName: string })[];
  /** Inscription seulement : réponse du serveur sur le code de parrainage saisi (jamais bloquante). */
  referral?: { applied: boolean; reason?: string; message: string };
  /** Inscription seulement : réponse du serveur sur le code promo saisi (offre commerciale, jamais bloquante). */
  promo?: { applied: boolean; reason?: string; message: string; beta?: { days: number; plan: PaidPlan; endsAt?: string } };
  /** Accès bêta (code BETA2026SELIO) : badge, rappels, écran de bienvenue et écran de blocage ; absent ou null sans bêta. */
  beta?: BetaStatus | null;
}

export interface OverviewData {
  period: PeriodPreset;
  sales: SalesKpis;
  previousSales: SalesKpis;
  stock: StockKpis;
  series: SeriesPoint[];
  counts: { openConversations: number; unreadMessages: number; pendingOrders: number; jobsAwaiting: number; jobsFailed: number };
  alerts: { id: string; tone: "warning" | "danger" | "info"; title: string; description: string; to: string }[];
  recentOrders: Order[];
  recentConversations: Conversation[];
  staleItems: InventoryItem[];
  /** Libellé humain de la période (« octobre 2026 » pour ce mois-ci). */
  periodLabel: string;
  /** Données des graphiques ajoutables. */
  dashboard: DashboardData;
  /** Rendement du dressing (note moyenne, annonces à republier). */
  dressing: DressingSummary;
}

export interface AnalyticsData {
  period: PeriodPreset;
  sales: SalesKpis;
  previousSales: SalesKpis;
  stock: StockKpis;
  series: SeriesPoint[];
  byCategory: BreakdownRow[];
  byChannel: BreakdownRow[];
  byBrand: BreakdownRow[];
  topItems: { item: InventoryItem; order: Order; marginCents: number }[];
}

export interface AnalyticsFilters {
  period: PeriodPreset;
  category?: string;
  channel?: string;
  granularity?: "day" | "week" | "month";
}

export interface ConversationDetail {
  conversation: Conversation;
  messages: Message[];
  customer: Customer;
  item: InventoryItem | null;
  connection: MarketplaceConnection | null;
  lastOffer: { offerCents: number; evaluation: NegotiationResult } | null;
}

export interface SuggestionResult {
  draft: Message;
  suggestion: ReplySuggestion;
  evaluation: NegotiationResult | null;
  source: "ai" | "fallback";
  provider: string;
  model: string;
  validated: boolean;
  rejectionReason: string | null;
  simulated: boolean;
}

export interface CustomerTimeline {
  customer: Customer;
  conversations: Conversation[];
  orders: (Order & { item: InventoryItem | null })[];
  events: { at: string; kind: "message" | "order" | "note" | "created"; label: string; to?: string }[];
  totals: { orders: number; revenueCents: number; marginCents: number };
}

export interface AutomationState {
  globalPaused: boolean;
  pausedAt: string | null;
  actionsToday: number;
}

/**
 * Utilisation du mois (miroir de `UsageReport` dans packages/core/src/services/billing.ts) :
 * champs historiques, compteurs généraux avec alerte à 80 % (`counters`) et un bloc par filiale
 * (`studio`, `track`, `cloud`). `period.from` est le 1er du mois (UTC) : la date de remise à zéro.
 */
export interface UsageSummary extends SubsidiaryUsage {
  period: { from: string; to: string };
  aiRequests: number;
  automationActions: number;
  connectorSyncs: number;
  exports: number;
  extensionCaptures: number;
  quotas: Subscription["quotas"];
  itemsCount: number;
  connectionsCount: number;
  membersCount: number;
  counters: { aiRequests: UsageCounter; items: UsageCounter; connections: UsageCounter; members: UsageCounter };
  /** Au moins un compteur à 80 % ou plus. */
  warning: boolean;
}

/** Utilisation d'un client vue par l'opérateur (miroir de `AdminOrgUsage` dans packages/core/src/services/admin.ts). */
export interface AdminOrgUsage {
  id: string;
  name: string;
  plan: Plan;
  status: string;
  createdAt: string;
  counters: UsageSummary["counters"];
  studio: SubsidiaryUsage["studio"];
  track: SubsidiaryUsage["track"];
  cloud: SubsidiaryUsage["cloud"];
  /** Actions automatiques du mois (information, sans quota mensuel). */
  automationActions: number;
  /** Pourcentage du compteur le plus avancé (0–100). */
  maxPercent: number;
  warning: boolean;
  exceeded: boolean;
}

export interface AdminUsageReport {
  period: { from: string; to: string };
  orgs: AdminOrgUsage[];
}

export interface ServiceStatus {
  name: string;
  ok: boolean;
  status: string;
  message: string;
  latencyMs: number | null;
  checkedAt: string;
}

/** État de l'IA (Paramètres › Assistant IA) : taux sur la période, quota du mois, limites de la passerelle. */
export interface AiHealthData extends AiHealthSummary {
  quota: { used: number; limit: number; planLimit: number; orgLimit: number; monthStart: string };
  limits: { timeoutMs: number; concurrency: number; maxPending: number; circuitFailures: number; circuitCooldownMs: number };
}

export interface AdminOverview {
  services: ServiceStatus[];
  queues: { name: string; waiting: number; active: number; failed: number; completed: number; paused: boolean }[];
  connectors: { provider: string; connections: number; byStatus: Record<string, number> }[];
  ai: { status: AiStatus; requests24h: number; failures24h: number; tokens24h: number; byOrg: { orgId: string; orgName: string; requests: number }[] };
  errors: { at: string; source: string; message: string; orgId: string | null }[];
  orgs: { id: string; name: string; plan: Plan; members: number; items: number; createdAt: string }[];
  plans: { plan: Plan; quotas: Subscription["quotas"]; orgCount: number }[];
}

/** Dressing intelligent : annonces en ligne avec note, rendement et plan de republication. */
export interface DressingListing {
  item: InventoryItem;
  performance: ListingPerformance;
  plan: RepublicationPlan;
}
export interface DressingQuery {
  /** due = à republier ; 7/14/30 = en ligne depuis au moins N jours ; weak = note < 60. */
  filter?: "all" | "due" | "7" | "14" | "30" | "weak";
  sort?: "online_desc" | "score_asc" | "score_desc" | "views_desc" | "favorites_desc";
  q?: string;
  connectionId?: string;
}
export interface DressingData {
  listings: DressingListing[];
  summary: DressingSummary;
  leaderboard: VariantLeaderboardRow[];
  republishAfterDays: number;
}
export interface MarketQuery {
  windowDays?: number;
  category?: string;
}
export interface MarketData extends MarketInsights {
  /** demo_simulator : marché fictif ; observations : annonces observées par le radar et l'extension. */
  source: "demo_simulator" | "observations";
  observedCount: number;
  generatedAt: string;
}
export interface AutoBuyRunResult {
  evaluated: number;
  bought: number;
  spentCents: number;
  skipped: { reason: string; count: number }[];
  /** Compte Achat utilisé (null = aucun compte Achat actif). */
  account?: { id: string; label: string } | null;
  /** Vrai : un verrou de Radar Auto est fermé, rien n'a été évalué (`reasons`). */
  disabled?: boolean;
  reasons?: string[];
  /** Achats en attente de la validation 3-D Secure du client. */
  awaiting3ds?: number;
  /** Achat réel ouvert sur le serveur (sinon essai à blanc, enregistré « simulé »). */
  realPurchase?: boolean;
  notice?: string;
}

// ---------------------------------------------------------------- Selio Radar (miroir de packages/core/src/services/radar.ts)

/**
 * Résultat d'une analyse (miroir de `RunSearchResult`). Les champs autres que `found` sont facultatifs :
 * la démonstration et les serveurs plus anciens ne les rendent pas tous.
 */
export interface RadarRunResult {
  found: number;
  autoBought?: number;
  source?: RadarSourceKind;
  /** Résultat de la lecture (null : aucune page lue). */
  outcome?: RadarReadOutcome | null;
  /** Lecture écartée (`too_soon`, `pages_per_minute`, `machine_paused`…), avec son explication. */
  skipped?: string | null;
  message?: string;
  itemsSeen?: number;
  duplicates?: number;
  factor?: number;
  intervalSeconds?: number;
  nextReadAt?: string | null;
  /** Vinted a arrêté la lecture : compte Cloud en pause. */
  paused?: boolean;
  /** Démonstration : lecture simulée, aucune page Vinted lue. */
  simulated?: boolean;
}

/** Statistiques de Radar ; `demo` : chiffres fictifs de la démonstration (jamais présentés comme mesurés). */
export interface RadarMetricsView extends RadarMetrics {
  demo?: boolean;
}

/** Verrou de Radar Auto (mêmes clés que `RadarAutoStatus`, packages/core/src/services/radar.ts). */
export type RadarAutoLockKey = "server" | "shared_address" | "organization" | "cloud" | "consent" | (string & {});

export interface RadarAutoLock {
  key: RadarAutoLockKey;
  /** Verrou levé. */
  ok: boolean;
  label: string;
  detail: string;
}

/**
 * État de Radar Auto (GET /api/radar/auto/status) : verrous et réglages. Radar Auto n'achète que si TOUS
 * les verrous sont levés ; le réglage n'est modifiable que si le verrou serveur (RADAR_AUTO_ENABLED,
 * comptes de l'équipe sur l'adresse partagée) est ouvert.
 */
export interface AutoBuyStatus {
  /** Tous les verrous levés et rien n'arrête les achats : Radar Auto peut acheter au prochain passage. */
  active: boolean;
  /** Verrou serveur ouvert pour cette organisation (RADAR_AUTO_ENABLED et comptes de l'équipe). */
  serverEnabled: boolean;
  /** Réglage de l'organisation. */
  orgEnabled: boolean;
  /** Achat réel ouvert (D11 : faux par défaut ; sinon le parcours s'arrête avant le paiement). */
  realPurchase: boolean;
  locks: RadarAutoLock[];
  /** Raisons qui empêchent Radar Auto d'acheter, en clair. */
  reasons: string[];
  /** Mention de l'adresse partagée (décision d'Ibrahim en attente). */
  notice: string;
  account: { id: string; label: string } | null;
  settings: AutoBuySettings;
  /** Démonstration : état simulé (serveur de démonstration, Radar Auto fermé). */
  simulated?: boolean;
  /** Achat instantané en 1 clic par Selio Cloud possible ; sinon pourquoi. */
  instantAvailable: boolean;
  instantReasons: string[];
}

/** Une affaire prête pour le « 1 clic » (miroir de `OpportunityDetail`). */
export interface OpportunityDetail extends Opportunity {
  search: { id: string; name: string; source: RadarSourceKind } | null;
  /** Demande d'achat active (ni annulée ni bloquée), s'il y en a une. */
  purchase: PurchaseRequest | null;
  /** Adresse de l'annonce sur Vinted (https, liste fermée des domaines), sinon null. */
  itemUrl: string | null;
}

/** Reprise après une validation 3-D Secure : directe, ou mise en file pour le worker (réponse 202). */
export interface ResumeResult {
  purchase: PurchaseRequest;
  /** Vrai : la relecture de la confirmation est en file dans le worker ; l'issue se lit dans la liste des achats. */
  queued: boolean;
}

/** Notifications Web Push (GET /api/push/config) : clé publique VAPID seulement, jamais la clé privée. */
export interface PushConfig {
  /** Le serveur a ses clés VAPID et peut envoyer des notifications. */
  enabled: boolean;
  publicKey: string | null;
  /** Pourquoi les notifications sont indisponibles (null si elles le sont). */
  reason: string | null;
  /** Démonstration : rien ne part d'un serveur, le test s'affiche sur cet appareil. */
  simulated?: boolean;
}

/** Résultat d'une notification de test. */
export interface PushTestResult {
  sent: number;
  /** Appareils abonnés visés. */
  devices?: number;
  failed?: number;
  /** Appareils désactivés (le service de notification a répondu 404 ou 410). */
  disabled?: number;
  /** Démonstration : rien n'est envoyé, `payload` s'affiche localement. */
  simulated?: boolean;
  payload?: RadarAlertPayload;
  message?: string;
}

export type RadarSettingsResult = { radar: RadarSettings; autoBuy: AutoBuySettings };

/** Compte Cloud vu par l'application (miroir de `CloudAccountView`, packages/core/src/services/cloud.ts). */
export interface CloudAccountView extends CloudAccount {
  connectionLabel: string;
  displayHandle: string | null;
  /** Actions du jour (UTC) ayant ouvert le navigateur pour ce compte (lectures de la messagerie non comprises). */
  actionsToday: number;
  /** Dernière lecture réussie de la messagerie Vinted de ce compte par le Cloud. */
  lastInboxSyncAt?: string | null;
  /** Rythme du compte (D66) : délais doublés après un avertissement de Vinted ; absent : rythme normal. */
  pacing?: { factor: number; adjusted: boolean; until: string | null };
}

/** Compte Vinted au rythme ajusté (miroir de `AccountPacingView`, packages/core/src/services/pacing.ts). */
export interface AccountPacingView {
  connectionId: string;
  label: string;
  factor: number;
  until: string;
  lastSignalAt: string | null;
}

/** Disponibilité du Cloud, plus ce que le serveur ajoute en mode connecté (apps/api/src/routes/cloud.ts). */
export interface CloudAvailabilityView extends CloudAvailability {
  /** Cloud activé sur ce serveur (CLOUD_ENABLED et Redis) ; absent en démonstration. */
  serverEnabled?: boolean;
  /** Heures actives appliquées par le serveur (CLOUD_ACTIVE_HOURS) ; sinon celles des contrats. */
  activeHours?: { startHour: number; endHour: number };
}

/** Filtres et page du journal Cloud (gardé 90 jours). */
export interface CloudJournalFilters {
  kind?: CloudActionKind;
  status?: CloudActionStatus;
  accountId?: string;
  page?: number;
  pageSize?: number;
}

/**
 * Ouverture d'une fenêtre de connexion : ticket à usage unique (jamais réaffiché), adresse du
 * WebSocket en mode connecté ; en démonstration, `simulated` et aucune adresse (rien ne touche Vinted).
 */
export interface CloudLoginStart extends CloudLoginTicket {
  socketUrl: string | null;
  simulated: boolean;
}

// ---------------------------------------------------------------- Selio Track et estimation des prix (§5.9, §5.10)

/**
 * Tendances d'un filtre (miroir de `TrackTrends`, packages/core/src/services/track.ts), plus les parts de
 * marques de la dernière lecture quand le serveur les rend (la démonstration les rend toujours).
 */
export interface TrackTrendsView extends TrackTrends {
  brandShares?: TrackBrandShare[];
}

/** Utilisation de Track sur le mois : quotas du plan (Pro 5 / 10 / 30, Agence 25 / 50 / 150), historique. */
export interface TrackUsageView {
  plan: Plan;
  /** Track compris dans l'offre (Pro et Agence) ; sinon page « compris à partir de Pro ». */
  available: boolean;
  /** Flux des ventes : Agence seulement. */
  salesFeed: boolean;
  filters: UsageCounter;
  scans: UsageCounter;
  photoSearches: UsageCounter;
  /** Historique gardé (mois) : 3 en Pro, 12 en Agence. */
  historyMonths: number;
  period: { from: string; to: string };
  /** Source des lectures sur ce serveur : simulateur (par défaut) ou pages publiques lues par Selio Cloud. */
  source?: TrackSource;
  sourceLabel?: string;
  notices?: string[];
  /** Scans et recherches par photo par mois, dans la limite de l'historique du plan (le plus ancien d'abord). */
  history?: { month: string; scans: number; photoSearches: number }[];
}

/** État du modèle de prix (GET /api/pricing/model), avec le volume de la base de références quand le serveur le rend. */
export interface PricingModelView extends PriceModelStatus {
  /** Version chargée en mémoire par l'API (null : aucune). */
  loaded?: string | null;
  references?: { real: number; demo: number; minimum: number };
}

/**
 * Annonce rédigée par Studio, avec l'estimation des prix (absente des serveurs plus anciens). Rédigée à
 * partir d'une préparation validée : marque, taille, matière et mesures reprises avec leur provenance.
 */
export type StudioDraft = ListingDraft & { pricing?: PriceEstimate | null; prepId?: string; fields?: StudioFields; measurements?: NamedMeasurementField[] };

// ---------------------------------------------------------------- Studio façon Kavis (§5.11)

/** Photo envoyée à la préparation : photo réduite par le navigateur (data URL) OU clé de stockage, et rôle indiqué par le vendeur. */
export interface StudioPrepPhotoInput {
  id: string;
  url?: string;
  key?: string;
  /** Rôle corrigé par le vendeur (« c'est l'étiquette ») : il prime sur le tri du modèle. */
  role?: PhotoRole;
}

/** Demande de préparation (miroir de `studioPrepareInput`, packages/core/src/services/studio.ts). */
export interface StudioPrepareRequest {
  photos: StudioPrepPhotoInput[];
  itemId?: string | null;
  category?: ItemCategory | null;
  garmentKind?: GarmentKind;
  /** Type de pièce en quelques mots (« jean slim ») : sert seulement à choisir les mesures à demander. */
  notes?: string;
  /** Indications du vendeur : provenance « seller ». */
  hints?: StudioSellerHints;
}

/**
 * Démonstration seulement : ce qui est « visible » sur une photo d'exemple pour le simulateur (rôle, article,
 * texte de l'étiquette, mesures lisibles sur le mètre ruban). Jamais transmis au serveur ; sans ces indices,
 * le simulateur ne lit rien (étiquette illisible, aucun ruban), honnêtement.
 */
export interface DemoPhotoContent {
  /** Nom du fichier : le simulateur en déduit seulement un rôle (« etiquette.jpg », « metre.jpg »). */
  name?: string;
  role?: PhotoRole;
  group?: number;
  label?: StudioSimulatorHints["label"];
  tape?: StudioSimulatorHints["tape"];
  ocrText?: string;
  /** Ce que montre la photo d'exemple (type de pièce, couleurs) : repris pour la rédaction, jamais deviné sur une photo du vendeur. */
  visible?: { piece?: string; colors?: string[] };
}

export interface StudioPrepareOptions {
  simulator?: { photos: Record<string, DemoPhotoContent> };
}

/** Article d'une préparation (miroir de `StudioPrepArticleView`). */
export type StudioPrepArticleView = StudioPrepArticle & { prepId: string; status: "draft" | "validated" };
/** Préparation complète (miroir de `StudioPrepResult`) : rôles des photos, articles, avertissements. */
export type StudioPrepResultView = Omit<StudioPrep, "articles"> & { batchId: string; articles: StudioPrepArticleView[] };

/** Une préparation enregistrée (miroir de `StudioPrepView`). */
export interface StudioPrepView {
  prepId: string;
  batchId: string;
  articleGroup: number;
  status: "draft" | "validated";
  itemId: string | null;
  garmentKind: GarmentKind;
  category: ItemCategory | null;
  fields: StudioFields;
  measurements: NamedMeasurementField[];
  questions: SellerQuestion[];
  warnings: string[];
  /** Photos de l'article : rôle, confiance du tri et provenance du rôle (modèle ou vendeur, jamais déduite de la confiance). */
  photos: { index: number; id: string; key: string | null; role: PhotoRole; confidence: number; roleSource: PhotoRoleSource }[];
  photoIndexes: number[];
  modelPhotoIndexes: number[];
  careSymbols: string[];
  tapeVisible: boolean;
  sizeReference: { brand: string; reference: string; size: string | null } | null;
  simulated: boolean;
  shareMeasurements: boolean;
  validatedAt: string | null;
  listingGeneratedAt: string | null;
  createdAt: string;
}

/**
 * Réponses du vendeur (miroir de `studioPrepAnswers`) : une valeur devient « seller », null laisse le champ
 * vide (« je ne sais pas »), un champ absent garde sa valeur lue.
 */
export interface StudioPrepAnswersInput {
  fields?: Partial<Record<LabelFieldName, string | null>>;
  measurements?: Partial<Record<MeasurementName, number | null>>;
  garmentKind?: GarmentKind;
  itemId?: string | null;
  /** « Partager anonymement la mesure » avec la base des références (marque, référence, taille, mesures ; rien d'autre). */
  shareMeasurements?: boolean;
}

export interface ValidatePrepResultView {
  prep: StudioPrepView;
  shared: { done: boolean; reason: string | null };
}

/** Rédaction d'une annonce à partir d'une préparation validée (rien n'est relu sur l'étiquette ni le ruban). */
export interface StudioGenerateFromPrepInput {
  prepId: string;
  photos: GeneratorPhoto[];
  connectionId?: string | null;
  hints?: { notes?: string; purchasePriceCents?: number };
}

/** Photos portées : poses proposées (miroir de `WORN_POSES`). */
export type WornPose = "front" | "three_quarter" | "back";

/** Une demande de photo portée (miroir de `WornPhotoView`, packages/core/src/services/worn-photos.ts). */
export type WornPhotoView = WornPhotoJob & {
  pose: WornPose;
  startedAt: string | null;
  finishedAt: string | null;
  /** Prix unitaire du dépassement accepté (centimes) ; 0 = dans le quota du plan. */
  overageCents: number;
  overageAcceptedAt: string | null;
  billed: boolean;
};

export interface WornPhotoRequestInput {
  /** Clé de stockage de la photo (`org/<org>/studio-photo/…`), obtenue par `uploadStudioPhoto`. */
  photoKey: string;
  itemId?: string | null;
  pose?: WornPose;
  /** Accord explicite pour une photo au-delà du quota (facturée au renouvellement). Jamais implicite. */
  acceptOverage?: boolean;
  /** Prix unitaire affiché au moment de l'accord (centimes) : le serveur refuse (409) s'il a changé entre-temps. */
  acceptedUnitCents?: number;
}

/**
 * État des photos portées : quota du mois, dépassement (réglage serveur, prix PROPOSÉ), fenêtre de nuit,
 * fournisseur. Sans fournisseur choisi, `provider.configured` est faux : les demandes sont refusées la nuit,
 * quota rendu.
 */
export interface WornPhotoStatusView {
  counter: UsageCounter;
  /** Quotas des offres, pour l'affichage (Pro 10, Agence 30). */
  planQuota: number;
  overage: {
    /** Réglage serveur WORN_OVERAGE_ENABLED (faux par défaut) : sans lui, la case d'accord est désactivée. */
    enabled: boolean;
    unitCents: number;
    /** Prix proposé, pas décidé (docs §7). */
    proposal: boolean;
    /** Abonnement en cours avec carte enregistrée : le dépassement est facturé au renouvellement. */
    billable: boolean;
  };
  window: { startHour: number; endHour: number; timezone: string };
  nextWindow: { start: string; end: string; inWindow: boolean };
  provider: { name: string; configured: boolean; message: string | null };
}

export interface WornPhotosView {
  jobs: WornPhotoView[];
  status: WornPhotoStatusView;
}

/** Photo envoyée au stockage pour une demande (clé de l'organisation, jamais d'URL publique). */
export interface StoredStudioPhoto {
  key: string;
  /** URL de lecture signée et courte, ou la photo elle-même en démonstration. */
  readUrl: string | null;
}

// ---------------------------------------------------------------------------
// Négociation avancée et fonctions « que Bleam n'a pas » (§5.12 à §5.14)
// ---------------------------------------------------------------------------

/** Champ écarté par la validation de la sortie du modèle (valeur absente du texte, secret, lien…). */
export interface MigrationRejectedField {
  sourceLabel: string;
  code: string;
  reason: string;
}

/**
 * Résultat d'une conversion « ancien → nouveau » (texte collé, captures, fichier RGPD) : la correspondance
 * proposée, jamais appliquée tant que le client n'a pas coché les champs à reprendre.
 */
export interface MigrationConversion {
  /** Identifiant de la correspondance enregistrée par la conversion : seul ce brouillon peut être appliqué, une fois. */
  id: string;
  mapping: MigrationMapping;
  rejected: MigrationRejectedField[];
  /** Ce qui a servi : mon IA perso (texte, captures) ou la lecture du fichier (catalogue, sans IA). */
  via: "ai" | "file";
  /** Format du fichier importé (JSON, CSV, texte) ; null pour un texte collé ou des captures. */
  fileFormat: "json" | "csv" | "text" | "empty" | null;
  /** Démonstration : simulateur (captures non lues). */
  simulated: boolean;
}

/** Archive ZIP d'un autre outil, lue par le serveur (miroir de `ZipImportResult`). */
export interface MigrationZipView {
  files: MigrationZipFileReport[];
  /** Réglages trouvés : correspondance « ancien → nouveau » à valider (null : aucun réglage). */
  settings: MigrationConversion | null;
  /** Filtres trouvés : aperçu et charge utile à confirmer par l'import des filtres. */
  filters: { preview: FiltersImportPreview; payload: string } | null;
  warnings: string[];
}

/** Application des seuls champs cochés. */
export interface MigrationApplyView {
  organization: Organization;
  applied: { id: string; target: string; value: number | string | boolean }[];
  skipped: { id: string; reason: string }[];
  /** Règles d'automatisation mises à jour (relance…). */
  rulesUpdated: RuleKind[];
}

/** Lot intelligent, avec ses articles, l'acheteur et sa conversation (pour préparer le brouillon). */
export interface BundleSuggestionView extends BundleSuggestion {
  items: Pick<InventoryItem, "id" | "title" | "brand" | "size" | "listedPriceCents" | "photos">[];
  customer: Pick<Customer, "id" | "displayName"> | null;
  /** Conversation ouverte avec cet acheteur (brouillon d'offre de lot) ; null : texte à copier. */
  conversationId: string | null;
}

/** Une ligne « achat → revente » de la marge de bout en bout. */
export interface EndToEndMarginRow {
  itemId: string;
  title: string;
  status: "projected" | "realized";
  /** Origine du prix d'achat : achat Radar (demande d'achat) ou saisie dans le stock. */
  purchaseSource: "radar" | "manual";
  at: string | null;
  costCents: number;
  revenueCents: number;
  marginCents: number;
  marginRate: number;
  priceKnown: boolean;
}

/** Marge de bout en bout : vendus sur la période (réalisée) et stock (projetée). */
export interface EndToEndMarginsView extends MarginsByPeriod {
  period: PeriodPreset;
  /** Achats passés par Radar parmi les lignes. */
  radar: MarginTotals;
  rows: EndToEndMarginRow[];
}

export type DeclarationThresholdsView = ThresholdStatus & { enabled: boolean };

/** Une mesure des limites de Vinted enregistrée (organisation, ou équipe : `orgId` null). */
export interface VintedLimitsRecordView {
  id: string;
  orgId: string | null;
  maxCounterOffersPerConversation: number;
  offerDurationHours: number;
  minDelayBetweenMessagesSeconds: number;
  source: "default_conservative" | "measured";
  measuredAt: string | null;
  note: string | null;
  createdAt: string;
}

/** Limites appliquées et leur origine (GET /api/negotiation/limits). */
export interface VintedLimitsView {
  limits: VintedLimits;
  /** Mesure de l'organisation, mesure de l'équipe Selio, ou réglages (valeurs par défaut de Selio). */
  origin: "org_measured" | "global_measured" | "settings";
  status: { measured: boolean; label: string };
  /** Comptes Vinted au rythme ajusté après un avertissement de Vinted (D66) ; absent : aucun. */
  pacing?: AccountPacingView[];
  history: VintedLimitsRecordView[];
  canRecord: { org: boolean; global: boolean };
}

/**
 * Page Parrainage (GET /api/referral) : la vue du serveur, plus `proposal` quand l'offre « un mois offert
 * aux deux » n'est pas encore ouverte (démonstration : REFERRAL_ENABLED est faux par défaut côté serveur).
 * `enabled: false` : page et lien masqués.
 */
export type ReferralView = ReferralOverview & { proposal: boolean };

/** Application d'un code promo (POST /api/billing/offer) : la vérification, plus l'offre enregistrée. */
export type PromoApplyResult = PromoCheckResult & { applied: boolean; redemption?: OfferRedemption };

/** DELETE /api/admin/offers/:id : supprimée (jamais utilisée) ou archivée (déjà utilisée). */
export interface OfferDeleteResult {
  deleted: boolean;
  archived: boolean;
  offer: CommercialOffer | null;
}

/** Santé d'un composant de l'API (miroir de `ComponentStatus`, packages/core/src/services/supervision.ts). */
export type HealthComponentStatus = "ok" | "inline" | "down";

/** État d'une cible supervisée (miroir de `TargetState`). */
export interface SupervisionTargetView {
  name: string;
  url: string;
  status: "unknown" | "up" | "down";
  consecutiveFailures: number;
  failingSince: string | null;
  downSince: string | null;
  lastAlertAt: string | null;
  lastCheckedAt: string | null;
  lastOkAt: string | null;
  lastStatusCode: number | null;
  lastLatencyMs: number | null;
  lastError: string | null;
}

/** Une vérification enregistrée (miroir de `SupervisionCheckRow`). */
export interface SupervisionCheckView {
  target: string;
  ok: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  error: string | null;
  event: "alert" | "reminder" | "recovered" | null;
  /** Canaux réellement délivrés (push + emails d'un vrai fournisseur) ; 0 : personne n'a été prévenu ; null : aucune notification. */
  delivered: number | null;
  checkedAt: string;
}

/** GET /api/health/details (opérateurs seulement) : santé de l'API, files, cibles supervisées et alertes. */
export interface HealthDetailsView {
  health: {
    ok: boolean;
    status: "ok" | "down";
    version: string;
    uptimeSeconds: number;
    checkedAt: string;
    checks: { database: HealthComponentStatus; redis: HealthComponentStatus; queue: HealthComponentStatus };
    latencyMs: { database: number | null; redis: number | null };
  };
  queues: { name: string; waiting: number; active: number; failed: number; completed?: number; paused: boolean }[];
  supervision: {
    failuresBeforeAlert: number;
    reminderMinutes: number;
    targets: SupervisionTargetView[];
    recent: SupervisionCheckView[];
    /** Toutes les alertes de la période gardée (7 jours, au plus 200), pas seulement les dernières vérifications. */
    alerts: SupervisionCheckView[];
  };
  /** Démonstration : données d'exemple, aucune vérification réelle. */
  simulated?: boolean;
}

export interface DataClient {
  readonly mode: Mode;
  // Session
  getSession(): Promise<Session | null>;
  login(input: { email: string; password: string }): Promise<Session>;
  /** `trialDays` : durée de l'essai, 14 jours (seule valeur ; carte enregistrée, rien débité avant la fin). */
  /** `referralCode` : code de parrainage saisi (facultatif, jamais bloquant : un code refusé est ignoré). */
  /** `promoCode` : code promo d'une offre commerciale (facultatif, jamais bloquant ; appliqué au premier paiement). */
  register(input: { email: string; password: string; displayName: string; orgName: string; trialDays?: TrialDays; referralCode?: string; promoCode?: string }): Promise<Session>;
  logout(): Promise<void>;
  switchOrg(orgId: string): Promise<Session>;
  /**
   * Mot de passe oublié : se résout toujours sans dire si un compte existe (aucune énumération) ;
   * si c'est le cas, un email avec un lien à usage unique (1 heure) part.
   */
  requestPasswordReset(email: string): Promise<void>;
  /** Nouveau mot de passe depuis le lien reçu par email ; `token_invalid` si le lien est inconnu, expiré ou déjà utilisé. */
  resetPassword(input: { token: string; password: string }): Promise<void>;
  /** Acceptation d'une invitation : mot de passe (et nom) définis, session ouverte dans l'organisation. */
  acceptInvite(input: { token: string; password: string; displayName?: string }): Promise<Session>;
  // Organisation
  updateOrg(input: { name?: string; settings?: Partial<OrgSettings> }): Promise<Organization>;
  listMembers(): Promise<(Membership & { user: User })[]>;
  /** Invitation : le membre, et (mode connecté) le lien à copier pour un compte créé pour l'occasion. */
  inviteMember(input: { email: string; role: Role }): Promise<Membership & { user: User; invite?: InviteOutcome }>;
  updateMemberRole(membershipId: string, role: Role): Promise<void>;
  removeMember(membershipId: string): Promise<void>;
  completeOnboardingStep(step: string): Promise<Organization>;
  /**
   * Démonstration seulement : voir l'application avec un autre rôle (null : revenir au sien). Les règles de
   * ce rôle s'appliquent alors aussi aux actions de la démo. Absent en mode connecté.
   */
  previewRole?(role: Role | null): Promise<Session>;
  /** Bêta : écran « Bienvenue dans la bêta » vu (POST /api/beta/welcome). Absent en démonstration. */
  markBetaWelcomeSeen?(): Promise<BetaStatus | null>;
  /** Inscription : vérification d'un code sans session (POST /api/offers/check-signup). Absent en démonstration. */
  checkSignupCode?(code: string): Promise<SignupCodeCheck>;
  // Parrainage (§5.15) : désactivé par défaut (REFERRAL_ENABLED), page masquée tant qu'il l'est
  getReferral(): Promise<ReferralView>;
  // Offres commerciales (promotions sur les forfaits, gérées par l'équipe Selio)
  /** Bandeau public (sans session) : offres actives avec bandeau. Démonstration : aucune tant qu'aucune n'est créée dans l'admin démo. */
  getOfferBanner(): Promise<PublicOffer[]>;
  /** Vérifie un code promo sans rien enregistrer (offre active, dans sa période, sous son maximum, forfait concerné). */
  checkPromoCode(input: { code: string; plan?: PaidPlan; cycle?: BillingCycle }): Promise<PromoCheckResult>;
  /** Offre appliquée à l'organisation (instantané de la remise), ou null. */
  getOrgOffer(): Promise<OfferRedemption | null>;
  /** Page Abonnement › « Ajouter un code promo » : une seule offre par organisation (refus 409 sinon). */
  applyPromoCode(input: { code: string; plan?: PaidPlan }): Promise<PromoApplyResult>;
  // Articles
  listItems(query: Partial<InventoryQuery>): Promise<Page<InventoryItem>>;
  listItemBrands(): Promise<string[]>;
  getItem(id: string): Promise<InventoryItem>;
  createItem(input: InventoryItemCreate): Promise<InventoryItem>;
  /** Marques et catégories déjà vendues (filtres d'Articles et stock) ; aucune vente : celles du stock. */
  listSoldFacets(): Promise<{ brands: string[]; categories: string[]; fromSales: boolean }>;
  /** « Publier sur Vinted » : une tâche par article, faite par l'extension ; refus avec la raison. */
  publishToVinted(itemIds: string[]): Promise<{ queued: number; refused: { itemId: string; reason: string }[] }>;
  /** Brouillon du générateur (« studio.generate ») : en stock, sans prix d'achat ni publication (contributeur photos compris). */
  createStudioDraft(input: StudioDraftInput): Promise<InventoryItem>;
  updateItem(id: string, input: InventoryItemUpdate): Promise<InventoryItem>;
  setItemStatus(id: string, status: InventoryItem["status"]): Promise<InventoryItem>;
  deleteItem(id: string): Promise<void>;
  /** Ajoute des photos à un article (droit « items.photos.write » : contributeur photos compris). */
  addItemPhotos(id: string, photos: Photo[]): Promise<InventoryItem>;
  bulkItems(action: BulkItemAction): Promise<{ affected: number }>;
  importItems(items: InventoryItemCreate[]): Promise<{ created: number }>;
  exportItemsCsv(): Promise<string>;
  itemHistory(id: string): Promise<InventoryEvent[]>;
  /** Compteurs de « Articles et stock » (valeur d'achat du stock : null sans « finances.read »). */
  itemSummary(): Promise<ItemSummary>;
  // Selio Manager : journal d'activité et raccourcis de l'utilisateur
  /** Journal d'activité (« org.read ») : ce que Selio, Studio, Selio Bot et l'équipe ont fait, le plus récent d'abord. */
  listActivity(query: ActivityQuery): Promise<ActivityPage>;
  /** Préférences de l'utilisateur connecté (raccourcis), les mêmes sur chaque appareil. */
  getPreferences(): Promise<UserPreferences>;
  updatePreferences(patch: UserPreferencesUpdate): Promise<UserPreferences>;
  // Clients
  listCustomers(query: Partial<CustomerQuery>): Promise<Page<Customer & { orderCount: number; revenueCents: number }>>;
  getCustomerTimeline(id: string): Promise<CustomerTimeline>;
  createCustomer(input: CustomerCreate): Promise<Customer>;
  updateCustomer(id: string, input: CustomerUpdate): Promise<Customer>;
  mergeCustomers(keepId: string, mergeId: string): Promise<Customer>;
  // Messagerie
  listConversations(query: Partial<ConversationQuery>): Promise<Page<Conversation & { customer: Customer; item: InventoryItem | null }>>;
  getConversation(id: string): Promise<ConversationDetail>;
  markConversationRead(id: string): Promise<void>;
  setConversationStatus(id: string, status: Conversation["status"]): Promise<void>;
  /** « Je réponds moi-même » : met le bot en pause (ou le réactive) dans cette conversation. */
  setConversationBot(id: string, paused: boolean): Promise<Conversation>;
  createDraft(input: { conversationId: string; body: string; offerCents?: number | null }): Promise<Message>;
  updateDraft(messageId: string, body: string): Promise<Message>;
  deleteDraft(messageId: string): Promise<void>;
  sendMessage(messageId: string): Promise<Message>;
  suggestReply(conversationId: string): Promise<SuggestionResult>;
  evaluateOffer(conversationId: string, offerCents: number): Promise<NegotiationResult>;
  simulateIncomingMessage(conversationId: string | null, body?: string): Promise<Conversation>;
  // Commandes
  listOrders(query: Partial<OrderQuery>): Promise<Page<Order & { item: InventoryItem | null; customer: Customer | null }>>;
  getOrder(id: string): Promise<{ order: Order; item: InventoryItem | null; customer: Customer | null; shipment: Shipment | null; marginCents: number }>;
  createOrder(input: OrderCreate): Promise<{ order: Order; created: boolean }>;
  updateOrder(id: string, input: Partial<Pick<Order, "salePriceCents" | "platformFeeCents" | "shippingCostCents" | "otherCostsCents">>): Promise<Order>;
  transitionOrder(id: string, status: OrderStatus, note?: string): Promise<Order>;
  updateShipment(orderId: string, input: Partial<Pick<Shipment, "carrier" | "trackingNumber" | "status">>): Promise<Shipment>;
  requestShippingDocument(orderId: string): Promise<Shipment>;
  // Analyses
  getOverview(period: PeriodPreset): Promise<OverviewData>;
  getAnalytics(filters: AnalyticsFilters): Promise<AnalyticsData>;
  exportAnalyticsCsv(filters: AnalyticsFilters): Promise<string>;
  /** Comptabilité : livre des recettes et registre des achats de l'année (finances). */
  getAccountingBook(year: number): Promise<AccountingBook>;
  exportAccountingCsv(year: number, kind: "recettes" | "achats"): Promise<string>;
  // Automatisations
  listRules(): Promise<AutomationRule[]>;
  createRule(input: AutomationRuleCreate): Promise<AutomationRule>;
  updateRule(id: string, input: Partial<AutomationRuleCreate>): Promise<AutomationRule>;
  deleteRule(id: string): Promise<void>;
  getAutomationState(): Promise<AutomationState>;
  setGlobalPause(paused: boolean): Promise<AutomationState>;
  // Selio Bot : état de chaque bot (règles, Selio Cloud, Radar Auto) et « Tout arrêter » (titulaire et administrateur)
  botSummary(): Promise<BotSummary>;
  /** Analyse des réponses : messages aux favoris et négociation (30 jours). */
  responseStats(): Promise<ResponseStats[]>;
  stopBots(): Promise<BotSummary>;
  resumeBots(): Promise<BotSummary>;
  runRuleNow(id: string): Promise<{ evaluated: number; created: number; skipped: { reason: string; count: number }[] }>;
  listJobs(query: Partial<JobQuery>): Promise<Page<Job>>;
  approveJob(id: string): Promise<Job>;
  cancelJob(id: string): Promise<Job>;
  retryJob(id: string): Promise<Job>;
  // Radar
  listSearches(): Promise<RadarSearch[]>;
  createSearch(input: RadarSearchCreate): Promise<RadarSearch>;
  updateSearch(id: string, input: Partial<RadarSearchCreate>): Promise<RadarSearch>;
  deleteSearch(id: string): Promise<void>;
  /** Analyse une recherche ; en direct, une lecture non prête est refusée avec son explication. */
  runSearch(id: string): Promise<RadarRunResult>;
  listOpportunities(query: { searchId?: string; status?: Opportunity["status"] }): Promise<Opportunity[]>;
  /** Une affaire (page « 1 clic ») : recherche d'origine, demande d'achat active, lien Vinted vérifié. */
  getOpportunity(id: string): Promise<OpportunityDetail>;
  setOpportunityStatus(id: string, status: Opportunity["status"]): Promise<Opportunity>;
  /** Mesures de Radar sur `days` jours : « à mesurer » tant qu'aucune lecture en direct n'existe. */
  radarMetrics(days?: number): Promise<RadarMetricsView>;
  /** Réglages Radar (alertes, heures calmes) et Radar Auto ; activer Radar Auto exige le verrou serveur. */
  updateRadarSettings(input: RadarSettingsUpdate): Promise<RadarSettingsResult>;
  // Bonnes affaires : validation en un clic et achat automatique
  /** « Je l'ai achetée » : report d'un achat fait par le client ; `paidCents` = prix réellement payé (port compris), sinon le coût estimé. */
  quickBuy(opportunityId: string, opts?: { paidCents?: number | null }): Promise<PurchaseRequest>;
  /** Achat instantané en 1 clic par Selio Cloud (réel), dans les limites et avec la validation bancaire du client. */
  instantBuy(opportunityId: string): Promise<PurchaseRequest>;
  runAutoBuy(): Promise<AutoBuyRunResult>;
  /** Verrous, réglages et dépense du jour de Radar Auto. */
  autoBuyStatus(): Promise<AutoBuyStatus>;
  /** Le client a validé le paiement 3-D Secure dans son application bancaire : Selio relit la confirmation. */
  resumePurchase(id: string): Promise<ResumeResult>;
  // Alertes Radar sur le téléphone (notifications de la PWA)
  pushConfig(): Promise<PushConfig>;
  /** Appareils abonnés de l'utilisateur (sans les clés). */
  listPushSubscriptions(): Promise<PushSubscriptionView[]>;
  subscribePush(input: PushSubscriptionInput): Promise<PushSubscriptionView>;
  unsubscribePush(endpoint: string): Promise<{ removed: boolean }>;
  /** Retire un appareil abonné de l'utilisateur (appareil perdu, ancien téléphone). */
  removePushSubscription(id: string): Promise<{ removed: boolean }>;
  /** Notification de test vers les appareils abonnés de l'utilisateur. */
  testPush(): Promise<PushTestResult>;
  // Générateur d'annonces (IA)
  /**
   * Annonce rédigée et prix conseillé (trois stratégies, explication en mots par mon IA perso). Avec `prepId`,
   * à partir d'une préparation validée : marque, taille, matière et mesures reprises telles quelles.
   */
  generateListing(input: ListingGenerationInput | StudioGenerateFromPrepInput): Promise<StudioDraft>;
  // Studio façon Kavis (§5.11) : préparer avant de générer
  /**
   * Tri des photos (face, dos, étiquette, mètre ruban, défauts ; regroupement par article), lecture de
   * l'étiquette et des mesures sur le mètre ruban, base des références. Chaque valeur porte sa provenance
   * ou reste vide avec une question au vendeur. Photos réduites par le navigateur (≤ 1 024 px, JPEG 0,8).
   */
  prepareStudio(input: StudioPrepareRequest, opts?: StudioPrepareOptions): Promise<StudioPrepResultView>;
  getStudioPrep(prepId: string): Promise<StudioPrepView>;
  /** Réponses du vendeur (provenance « seller ») ; la préparation devient « validée ». */
  validateStudioPrep(prepId: string, answers: StudioPrepAnswersInput): Promise<ValidatePrepResultView>;
  // Photos portées (Studio) : aucun fournisseur choisi, file de nuit, quota du plan
  /** Demandes (la plus récente d'abord) et état : quota du mois, dépassement, fenêtre de nuit, fournisseur. */
  wornPhotos(): Promise<WornPhotosView>;
  /** Envoie une photo réduite au stockage de l'organisation (URL signée) et rend sa clé. */
  uploadStudioPhoto(photo: GeneratorPhoto): Promise<StoredStudioPhoto>;
  /** Efface une photo envoyée pour Studio (`studio-photo`) quand la demande qui devait l'utiliser a échoué : rien ne reste dans le stockage. */
  deleteStudioPhoto(key: string): Promise<{ deleted: true; key: string }>;
  // Dépôt de photos (téléphone → PC) : lots de photos d'un article, effacés 7 jours après le dépôt
  listStudioDrops(): Promise<StudioDrop[]>;
  /** « Apprendre de mon dressing » : règles de couverture proposées d'après les annonces du vendeur. */
  learnStudioRules(): Promise<LearnedStudioRules>;
  /** Envoie les photos (déjà réduites) au stockage de l'organisation puis crée le lot ; rien ne reste en cas d'échec. */
  createStudioDrop(input: { title: string; note?: string | null; photos: GeneratorPhoto[] }): Promise<StudioDrop>;
  /** Note le lot comme ouvert dans Studio. */
  openStudioDrop(id: string): Promise<StudioDrop>;
  deleteStudioDrop(id: string): Promise<{ deleted: true; photosDeleted: number }>;
  /** Adresse d'affichage d'une photo du dépôt (signée et courte en mode connecté). */
  studioDropPhotoUrl(key: string): Promise<string>;
  /** 402 au-delà du quota, sauf dépassement activé sur le serveur ET accord explicite (`acceptOverage`). */
  requestWornPhoto(input: WornPhotoRequestInput): Promise<WornPhotoView>;
  /** Annule une demande encore en file : place de quota rendue, rien n'est facturé. */
  cancelWornPhoto(id: string): Promise<{ cancelled: true; id: string }>;
  // Dressing intelligent
  getDressing(query: DressingQuery): Promise<DressingData>;
  republishItem(id: string, variantId: string): Promise<InventoryItem>;
  // Gestion de stock intelligente (republication, baisse et hausse de prix, journal)
  getStockAutopilot(): Promise<StockAutopilotOverview>;
  updateStockAutopilot(input: StockAutopilotUpdate): Promise<StockAutopilotOverview>;
  stockJournal(query: StockEventQuery): Promise<Page<StockEvent>>;
  runStockAutopilot(): Promise<StockRunSummary>;
  // Analyse des revendeurs et des niches
  getMarketInsights(query: MarketQuery): Promise<MarketData>;
  // Selio Track (Pro et Agence) : statistiques seulement, aucune annonce, aucune photo, aucun pseudo
  /** Filtres suivis, avec la dernière et la prochaine lecture de leur empreinte (toutes les 2 h, partagée entre clients). */
  trackFilters(): Promise<TrackFilter[]>;
  /** 402 si Track n'est pas dans l'offre ou si le quota de filtres est atteint ; 409 si le même filtre est déjà suivi. */
  createTrackFilter(input: TrackFilterCreate): Promise<TrackFilter>;
  updateTrackFilter(id: string, input: TrackFilterUpdate): Promise<TrackFilter>;
  deleteTrackFilter(id: string): Promise<void>;
  /** Tendances sur 7, 30 (par défaut) ou 90 jours, bornées à l'historique du plan. */
  trackTrends(filterId: string, days?: number): Promise<TrackTrendsView>;
  trackScans(): Promise<TrackScan[]>;
  /** Scan de niche (marque × catégorie) : note sur 100 ; « données insuffisantes » ne consomme pas le quota. */
  runNicheScan(input: TrackScanInput): Promise<TrackScan>;
  trackPhotoSearches(): Promise<TrackPhotoSearch[]>;
  /** Recherche par photo (photo réduite par le navigateur, JAMAIS conservée) : description lue puis estimation. */
  trackPhotoSearch(input: TrackPhotoSearchInput): Promise<TrackPhotoSearch>;
  /** Flux des ventes agrégé par marque et catégorie (Agence seulement, 402 sinon). */
  trackSalesFeed(): Promise<TrackSalesFeed>;
  /** Quotas et utilisation de Track sur le mois, et disponibilité selon l'offre. */
  trackUsage(): Promise<TrackUsageView>;
  /** Alertes de tendance d'un filtre : réglage (coupé par défaut) et dernières alertes déclenchées. */
  trackFilterAlerts(filterId: string): Promise<TrackFilterAlerts>;
  /** Modifie le réglage des alertes d'un filtre (`enabled: false` coupe tout). Une alerte par règle et par 24 h au plus. */
  updateTrackFilterAlerts(filterId: string, rules: TrackAlertRulesInput): Promise<TrackFilterAlerts>;
  // Selio Track dans l'administration (opérateurs ; pause et reprise : rôle « tech »)
  adminTrack(): Promise<TrackAdminStatus>;
  adminPauseTrack(input: TrackManualPauseInput): Promise<TrackAdminStatus>;
  adminResumeTrack(): Promise<TrackAdminStatus>;
  // Estimation des prix
  /** Fourchette P25 / P50 / P75, trois stratégies, délai, méthode ; explication en mots si demandée (facultative). */
  estimatePrice(input: PriceEstimateInput): Promise<PriceEstimate>;
  /** État du modèle de prix : version, références, erreur mesurée ou « modèle non entraîné ». */
  pricingModelStatus(): Promise<PricingModelView>;
  // Achat assisté
  listPurchaseRequests(): Promise<(PurchaseRequest & { opportunity: Opportunity | null })[]>;
  createPurchaseRequest(input: { opportunityId: string; maxPriceCents: number; budgetCents: number }): Promise<PurchaseRequest>;
  confirmPurchaseRequest(id: string): Promise<PurchaseRequest>;
  cancelPurchaseRequest(id: string): Promise<PurchaseRequest>;
  // Connexions
  describeConnectors(): Promise<ConnectorDescriptor[]>;
  listConnections(): Promise<MarketplaceConnection[]>;
  createConnection(input: ConnectionCreate): Promise<MarketplaceConnection>;
  /** Renomme un compte, change sa catégorie (vente, achat, perso) ou son pseudo Vinted affiché. */
  updateConnection(id: string, input: ConnectionUpdate): Promise<MarketplaceConnection>;
  /** Chiffres utiles par compte : annonces en ligne, ventes du mois, achats, conversations ouvertes. */
  getConnectionStats(): Promise<AccountStats[]>;
  /** État de chaque compte Vinted (pause, signaux de Vinted, rythme ralenti, échecs). */
  getAccountsHealth(): Promise<AccountHealthView[]>;
  testConnection(id: string): Promise<ConnectionTestResult>;
  syncConnection(id: string): Promise<{ conversations: number; items: number; orders: number; simulated: boolean }>;
  disconnectConnection(id: string): Promise<MarketplaceConnection>;
  deleteConnection(id: string): Promise<void>;
  // Multi-canal et synchronisation du stock (D67)
  /** Annonces de l'article sur chaque plateforme. */
  listItemListings(itemId: string): Promise<ItemListing[]>;
  /** Lie une annonce existante (jamais une publication automatique). */
  addItemListing(itemId: string, input: ItemListingCreate): Promise<ItemListing>;
  /** « C'est fait » (retirée), remise en ligne à la main (jamais si l'article est vendu), lien ou référence. */
  updateItemListing(id: string, input: ItemListingUpdate): Promise<ItemListing>;
  deleteItemListing(id: string): Promise<void>;
  /** « Vendu sur … » : l'article est vendu, ses autres annonces passent « à retirer ». */
  markSoldOn(itemId: string, input: MarkSoldOnInput): Promise<MarkSoldOnResult>;
  /** « En vente sur : Vinted, Etsy » pour une page du stock. */
  getItemChannels(itemIds: string[]): Promise<ItemChannelsMap>;
  /** Annonces liées par compte (écran Comptes). */
  getListingCounts(): Promise<ConnectionListingCount[]>;
  /** Annonces à retirer et dernières synchronisations. */
  getStockSync(): Promise<StockSyncOverview>;
  /** Réexamine tout de suite les retraits en attente (sinon fait chaque minute par le serveur). */
  dispatchStockSync(): Promise<{ examined: number; queuedCloud: number; apiDone: number; apiFailed: number; manual: number }>;
  /** Relier une boutique Etsy (API officielle) : adresse d'autorisation d'Etsy. */
  etsyAuthorize(connectionId: string): Promise<{ url: string }>;
  // Jetons d'extension
  listExtensionTokens(): Promise<ExtensionToken[]>;
  createExtensionToken(input: { label: string }): Promise<{ token: ExtensionToken; secret: string }>;
  revokeExtensionToken(id: string): Promise<void>;
  /** Jeton du connecteur MCP (Claude, Cursor…) : portée « mcp », affiché une seule fois. */
  createMcpToken(input: { label: string }): Promise<{ token: ExtensionToken; secret: string }>;
  /** Association automatique : jeton remis par la page à l'extension Selio, jamais affiché ni gardé (mode connecté seulement). */
  issueExtensionPairingToken(): Promise<{ secret: string; tokenId: string; expiresAt: string }>;
  // IA
  getAiStatus(): Promise<AiStatus>;
  listAiRequests(): Promise<AiRequest[]>;
  /** Taux de réussite, quota du mois et limites, sur les `windowDays` derniers jours (30 par défaut). */
  getAiHealth(windowDays?: number): Promise<AiHealthData>;
  // Abonnement et consommation
  /**
   * Capacités du serveur (GET /api/capabilities) : ce qui est réellement branché. Démonstration : `demo: true`,
   * rien n'est masqué. Serveur pas encore à jour (404) : `LEGACY_SERVER_CAPABILITIES`.
   */
  getCapabilities(): Promise<ServerCapabilities>;
  /** Offre et quotas de l'organisation, lisibles par tout membre (aucune donnée de paiement). */
  getOrgPlan(): Promise<OrgPlan>;
  getSubscription(): Promise<Subscription>;
  getUsage(): Promise<UsageSummary>;
  /**
   * Démarre le paiement d'une offre payante (Starter, Pro ou Agence ; « free » n'est pas une offre) :
   * crée la page de paiement Stripe et renvoie son adresse (redirection). Pendant l'essai, la
   * carte est seulement enregistrée (rien débité avant la fin) ; carte déjà enregistrée = changement
   * d'offre sans formulaire (`orderToken` null). En démonstration, le succès est immédiat.
   */
  /** Récapitulatif avant confirmation : forfait, prix, remise retenue, fin d'essai, paiement simulé ou réel. */
  previewCheckout(plan: PaidPlan, opts?: { cycle?: BillingCycle }): Promise<CheckoutPreview>;
  startCheckout(plan: PaidPlan, opts?: { cycle?: BillingCycle }): Promise<CheckoutOutcome>;
  /** Changement de carte sans paiement (abonnement en cours) : autorisation de vérification annulée aussitôt. */
  startCardUpdate(): Promise<CheckoutOutcome>;
  /** Résiliation : l'accès continue jusqu'à la fin de la période payée (ou de l'essai). */
  cancelSubscription(): Promise<Subscription>;
  /** Annule une résiliation demandée tant que la période court. */
  reactivateSubscription(): Promise<Subscription>;
  /** Changement d'offre, appliqué au prochain renouvellement (carte enregistrée requise). */
  changePlan(plan: PaidPlan): Promise<Subscription>;
  listInvoices(): Promise<Invoice[]>;
  /** Facture prête pour un rendu imprimable (mentions, lignes, HT / TVA / TTC ou franchise). */
  getInvoice(id: string): Promise<InvoiceView>;
  // Sécurité et données
  listAuditLogs(limit?: number): Promise<AuditLog[]>;
  changePassword(input: { current: string; next: string }): Promise<void>;
  exportAllData(): Promise<Blob>;
  deleteOrganization(confirmName: string): Promise<void>;
  // Statut des services
  getServiceStatus(): Promise<ServiceStatus[]>;
  // Administration opérateur
  getAdminOverview(): Promise<AdminOverview>;
  /** Utilisation par client : compteurs du mois, pourcentage et alerte à 80 % pour chaque organisation. */
  getAdminUsage(): Promise<AdminUsageReport>;
  adminSetPlan(orgId: string, plan: Plan): Promise<void>;
  adminListAudit(limit?: number): Promise<AuditLog[]>;
  /** Supervision (Admin › Supervision) : dernières vérifications de /api/health et /api/ai/health, état, alertes. */
  getHealthDetails(): Promise<HealthDetailsView>;
  // Selio Admin : croissance et comptes (opérateurs « business » et « tech »)
  /** Tableau de croissance : comptes, essais, payants, accès offerts, qualifications, inscriptions, revenu mensuel estimé. */
  getAdminGrowth(): Promise<AdminGrowth>;
  /** Comptes (organisations) : recherche et filtres (qualification, plan, statut ou « granted » pour les accès offerts). */
  adminListAccounts(query?: AdminAccountsQuery): Promise<AdminAccountRow[]>;
  adminGetAccount(orgId: string): Promise<AdminAccountDetail>;
  /** Qualification (client, bêta, partenaire, équipe, test, bloqué) et note interne facultative. */
  adminQualifyAccount(orgId: string, input: AdminQualificationInput): Promise<AdminAccountDetail>;
  adminSetAccountNote(orgId: string, note: string): Promise<AdminAccountDetail>;
  /** Accès offert : plan payant jusqu'à une date (null : sans fin, équipe Selio seulement), sans débit. */
  adminGrantAccess(orgId: string, input: AdminGrantInput): Promise<AdminAccountDetail>;
  adminRevokeAccess(orgId: string): Promise<AdminAccountDetail>;
  /** Prolonge l'essai de 1 à 90 jours. */
  adminExtendTrial(orgId: string, days: number): Promise<AdminAccountDetail>;
  /** « Ajouter cette personne à mon organisation » : un membre du compte consulté rejoint l'organisation de l'opérateur. */
  adminAddToMyOrg(orgId: string, input: AdminAddToMyOrgInput): Promise<AdminAccountDetail>;
  /** Démonstration seulement : voir Selio Admin avec un autre rôle d'opérateur (null : revenir au sien, « tech »). */
  previewOperatorRole?(role: OperatorRole | null): Promise<Session>;
  /** Offres commerciales (Admin › Offres) : opérateurs « tech » et « business ». */
  adminListOffers(): Promise<CommercialOffer[]>;
  adminCreateOffer(input: OfferInput): Promise<CommercialOffer>;
  /** Modifier, activer ou désactiver, régler le bandeau. */
  adminUpdateOffer(id: string, input: OfferUpdate): Promise<CommercialOffer>;
  /** Suppression réelle si l'offre n'a jamais servi, sinon archivage. */
  adminDeleteOffer(id: string): Promise<OfferDeleteResult>;
  /** Moyens de paiement proposés sur la page de paiement Stripe (Admin › Moyens de paiement) : mêmes droits que les offres. */
  adminGetPaymentMethods(): Promise<PaymentMethodSettings>;
  adminUpdatePaymentMethods(enabled: PaymentMethodKey[]): Promise<PaymentMethodSettings>;
  // Selio Agent (aperçu) : marque blanche
  /** Marque blanche enregistrée (null tant qu'elle n'est pas personnalisée, et toujours en mode connecté). */
  getWhiteLabel(): Promise<WhiteLabel | null>;
  /** Enregistre la marque blanche dans la démonstration. Mode connecté : aperçu non enregistré (erreur « preview_only »). */
  saveWhiteLabel(input: WhiteLabelInput): Promise<WhiteLabel>;
  // Selio Cloud : accord, comptes, journal, fenêtre de connexion (le client se connecte lui-même)
  /** Le Cloud selon l'offre : compris (Agence), en option à prix à décider (Pro), indisponible (accès de base, Starter). */
  cloudAvailability(): Promise<CloudAvailabilityView>;
  /** Texte d'accord courant, version et dernier accord enregistré (valable pour la version courante ou non). */
  cloudConsent(): Promise<CloudConsentView>;
  /** Enregistre l'accord (case cochée) pour la version courante : utilisateur, date, empreinte du texte. */
  acceptCloudConsent(input: { version: string; accepted: true }): Promise<CloudConsentView>;
  cloudAccounts(): Promise<CloudAccountView[]>;
  /** Relie un compte Vinted au Cloud (accord valide, offre compatible, 10 comptes au plus) : il démarre « connexion à faire ». */
  enableCloudAccount(connectionId: string): Promise<CloudAccount>;
  pauseCloudAccount(id: string): Promise<CloudAccount>;
  /** Reprise ; après un signal de Vinted (CAPTCHA, avertissement…), `acknowledge: true` est exigé. */
  resumeCloudAccount(id: string, opts?: { acknowledge?: boolean }): Promise<CloudAccount>;
  /** Arrête le Cloud du compte : session effacée, tâches annulées. */
  stopCloudAccount(id: string): Promise<CloudAccount>;
  /** Supprime la session enregistrée en un clic (le compte repasse « connexion à faire »). */
  deleteCloudSession(id: string): Promise<CloudAccount>;
  /** Niveaux d'action ; « lourd » refusé tant que le réglage serveur ne l'ouvre pas (à décider). */
  updateCloudSettings(id: string, input: { levels: CloudActionLevel[] }): Promise<CloudAccount>;
  cloudJournal(filters: CloudJournalFilters): Promise<Page<CloudAction>>;
  exportCloudJournalCsv(filters: CloudJournalFilters): Promise<string>;
  /** Ouvre une fenêtre de connexion sécurisée pour un compte Cloud. */
  startCloudLogin(accountId: string): Promise<CloudLoginStart>;
  /** Ferme une fenêtre de connexion sans rien enregistrer. */
  cancelCloudLogin(loginSessionId: string): Promise<void>;
  /** Démonstration seulement : la connexion simulée aboutit (aucune saisie, rien ne touche Vinted). */
  completeSimulatedCloudLogin(loginSessionId: string): Promise<CloudAccount>;
  // Négociation avancée (§5.12)
  /** Enregistre une mesure des limites de Vinted faite à la main sur un compte de l'équipe (source et date fixées par le serveur). */
  recordVintedLimits(input: VintedLimitsMeasurementInput): Promise<VintedLimits>;
  /** Limites de Vinted RÉELLEMENT appliquées (mesure de l'organisation, de l'équipe, ou valeurs prudentes), avec l'historique. */
  getVintedLimits(): Promise<VintedLimitsView>;
  // Migration depuis un autre outil (§5.13) : texte collé, captures ou fichier RGPD, jamais de connexion à leur service
  convertMigration(input: MigrationConvertInput): Promise<MigrationConversion>;
  importMigrationFile(input: MigrationFileInput): Promise<MigrationConversion>;
  applyMigration(input: MigrationApplyInput): Promise<MigrationApplyView>;
  /** Archive ZIP d'un autre outil : fichiers classés, réglages à valider, aperçu des filtres (rien n'est créé). */
  importMigrationZip(input: MigrationZipInput): Promise<MigrationZipView>;
  // Export / import des filtres (Selio Bot, Selio Track) et actions groupées
  exportFilters(scope: FiltersExportScope, format: FiltersExportFormat): Promise<{ fileName: string; content: string; contentType: string }>;
  previewFiltersImport(input: FiltersImportInput): Promise<FiltersImportPreview>;
  importFilters(input: FiltersImportInput): Promise<FiltersImportResult>;
  bulkSearches(input: FiltersBulkInput): Promise<FiltersBulkResult>;
  bulkTrackFilters(input: FiltersBulkInput): Promise<FiltersBulkResult>;
  // Fonctions « que Bleam n'a pas » (§5.14)
  /** Lots intelligents : propositions (même acheteur, même marque et taille, articles anciens). */
  suggestBundles(): Promise<BundleSuggestionView[]>;
  /** Marge de bout en bout (prix d'achat Radar ou saisi → revente). */
  getEndToEndMargins(period: PeriodPreset): Promise<EndToEndMarginsView>;
  /** Où en est l'année face aux seuils de transmission des plateformes (information, jamais un conseil fiscal). */
  getDeclarationThresholds(): Promise<DeclarationThresholdsView>;
  // Démo
  resetDemo(): Promise<void>;
  // Usage (pour la page Consommation)
  listUsageEvents(limit?: number): Promise<UsageEvent[]>;
  // Aide : réponse rédigée à partir de la FAQ (IA en mode connecté, recherche locale en démo)
  // `onPartial` (mode connecté) : texte déjà écrit par l'IA, transmis au fil de l'eau ; la réponse finale le remplace.
  askHelp(question: string, onPartial?: (text: string) => void): Promise<HelpAnswer>;
  /** « Parler à un conseiller » : message transmis à l'équipe Selio (réponse par email). */
  requestAdvisor(input: AdvisorRequestInput): Promise<AdvisorRequestResult>;
  /** Recherche sur internet (Groq, quota par jour). */
  webSearch(question: string): Promise<WebSearchAnswer>;
  webSearchStatus(): Promise<{ enabled: boolean; remaining: number; limit: number }>;
  /** Selio Admin › Conseiller. */
  adminListAdvisorRequests(opts?: { open?: boolean }): Promise<AdvisorRequest[]>;
  adminSetAdvisorHandled(id: string, handled: boolean): Promise<AdvisorRequest>;
  /** Selio Admin › Tests réels (opérateur technique, serveur de production seulement). */
  adminRealTestsOverview(): Promise<RealTestsOverview>;
  /** Comptes Vinted des clients (recherche par nom), pour tester sur le compte d'un client qui a donné son accord. */
  adminRealTestsClientAccounts(q: string): Promise<RealTestsOverview["accounts"]>;
  adminRealTestRun(id: string): Promise<RealTestRunView>;
  adminLaunchRealTests(input: RealTestsLaunchInput): Promise<RealTestRunView>;
  adminCancelRealTests(id: string): Promise<RealTestRunView>;
}

export class DataError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400, public readonly details?: unknown) {
    super(message);
    this.name = "DataError";
  }
}

/** Règles de couverture apprises du dressing du vendeur (rien n'est enregistré tant qu'il ne valide pas). */
export interface LearnedStudioRules {
  rules: { type: StockArticleType; coverRole: "front" | "back" | "detail"; coverStyle: "any" | "folded" | "flat" | "worn" | "hanger"; label: string; examples: string[]; agreeing: number }[];
  analyzed: number;
  skipped: number;
}
