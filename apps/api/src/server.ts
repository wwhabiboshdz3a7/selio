import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import websocket from "@fastify/websocket";
import { createAIService } from "@selio/ai";
import { Db, SecretBox, createPool } from "@selio/db";
import { wornPhotos, type Services } from "@selio/core";
import { createPaymentProvider, loadPaymentConfig } from "@selio/connectors";
import { effectivePaymentMode } from "@selio/contracts";
import { createEmailProvider, loadEmailConfig, type EmailLogger } from "@selio/email";
import { createStorageClient, loadStorageConfig } from "@selio/storage";
import { allowedOrigins, cloudServicesConfig, operatorsConfig, supportEmails, radarServicesConfig, referralServicesConfig, startupNotices, studioServicesConfig, trackServicesConfig, type ApiEnv } from "./config";
import { errorHandler } from "./errors";
import { JSON_GUARD_MESSAGES, checkJsonShape, isJsonContainer } from "./lib/json-guard";
import authPlugin from "./plugins/auth";
import rolesPlugin from "./plugins/roles";
import doubleSubmitPlugin from "./plugins/double-submit";
import betaGatePlugin from "./plugins/beta-gate";
import authRoutes from "./routes/auth";
import orgRoutes from "./routes/org";
import itemRoutes from "./routes/items";
import mcpRoutes from "./routes/mcp";
import customerRoutes from "./routes/customers";
import conversationRoutes from "./routes/conversations";
import orderRoutes from "./routes/orders";
import analyticsRoutes from "./routes/analytics";
import automationRoutes from "./routes/automations";
import stockRoutes from "./routes/stock";
import radarRoutes from "./routes/radar";
import connectionRoutes from "./routes/connections";
import stockSyncRoutes from "./routes/stock-sync";
import { EtsyClient, etsyConfigFromEnv } from "@selio/connectors";
import aiRoutes from "./routes/ai";
import billingRoutes from "./routes/billing";
import miscRoutes from "./routes/misc";
import extRoutes from "./routes/ext";
import extToolsRoutes from "./routes/ext-tools";
import studioRoutes from "./routes/studio";
import helpRoutes from "./routes/help";
import uploadsRoutes from "./routes/uploads";
import storageLocalRoutes from "./routes/storage-local";
import cloudRoutes from "./routes/cloud";
import botRoutes from "./routes/bot";
import pushRoutes from "./routes/push";
import trackRoutes from "./routes/track";
import filtersRoutes from "./routes/filters";
import pricingRoutes from "./routes/pricing";
import adminRoutes from "./routes/admin";
import negotiationRoutes from "./routes/negotiation";
import migrationRoutes from "./routes/migration";
import referralRoutes from "./routes/referral";
import offerRoutes from "./routes/offers";
import betaRoutes from "./routes/beta";
import comptesRoutes from "./routes/comptes";
import adminAccountsRoutes from "./routes/admin-accounts";
import adminRealTestsRoutes from "./routes/admin-real-tests";
import activityRoutes from "./routes/activity";
import capabilitiesRoutes from "./routes/capabilities";
import { StoragePhotoStore } from "./studio-photos";
import { MAINTENANCE_QUEUE, RADAR_QUEUE, createQueues, type QueueHandle } from "./queue";
import { PRICE_MODEL_REFRESH_MS, createApiPricingServices, refreshPriceModel, schedulePriceModelRefresh } from "./pricing";
import { WebPushSender, loadVapidConfig } from "./push";
import { aiRelayRoutes, aiRelayTickets } from "./ai-relay";
import { CLOUD_LOGIN_QUEUE, createRedisCloudRelay, maskSecretsInUrl, type CloudRelay } from "./cloud-relay";

export const API_VERSION = "0.1.0";

export interface BuiltServer {
  app: FastifyInstance;
  services: Services;
  queues: QueueHandle;
  /** Relais Redis de la fenêtre de connexion du Cloud (null sans CLOUD_ENABLED ou sans REDIS_URL). */
  cloudRelay: CloudRelay | null;
}

/** Client Etsy (API officielle) si l'application Etsy est configurée, sinon null : aucun appel. */
function etsyApiFromEnv(env: Record<string, string | undefined>): EtsyClient | null {
  const cfg = etsyConfigFromEnv(env);
  return cfg ? new EtsyClient(cfg) : null;
}

export function buildServices(env: ApiEnv, overrides: Partial<Services> = {}, logger?: EmailLogger): Services {
  const db = overrides.db ?? new Db(createPool(env.DATABASE_URL));
  const relayTickets = aiRelayTickets(env.REDIS_URL);
  const ai = overrides.ai ?? createAIService({ config: env, allowFallback: env.ALLOW_AI_FALLBACK, logger, ...(relayTickets ? { issueRelayTicket: relayTickets.issue } : {}) });
  // Emails : « noop » (journalisé, adresse masquée) tant qu'aucun SMTP n'est configuré ; les tests injectent le leur.
  const email = overrides.email ?? createEmailProvider(loadEmailConfig(env), { logger });
  // Paiement Stripe : null sans STRIPE_SECRET_KEY (aucune commande créée) ; les tests injectent un client à HTTP simulé.
  const payments = overrides.payments !== undefined ? overrides.payments : createPaymentProvider(loadPaymentConfig(env), { logger });
  // Notifications Web Push (alertes Radar, notification de test) : absent sans clés VAPID ; les tests injectent le leur.
  const vapid = loadVapidConfig(env);
  const push = "push" in overrides ? overrides.push : vapid ? new WebPushSender(vapid) : undefined;
  const now = overrides.now ?? (() => new Date());
  return {
    db,
    ai,
    secrets: overrides.secrets ?? new SecretBox(env.SECRETS_ENCRYPTION_KEY),
    now,
    allowAiFallback: env.ALLOW_AI_FALLBACK,
    version: API_VERSION,
    email,
    publicWebUrl: overrides.publicWebUrl ?? env.PUBLIC_WEB_URL,
    payments,
    // Paiement simulé (PAYMENT_MODE=simulated, ou « auto » sans clé Stripe) : offre enregistrée sans carte, aucun débit.
    billing: overrides.billing ?? { franchiseTva: env.FRANCHISE_TVA, paymentMode: effectivePaymentMode(env.PAYMENT_MODE === "revolut" ? "auto" : env.PAYMENT_MODE, payments?.name ?? null) },
    // Réglages du Cloud (actions lourdes, comptes par organisation, navigateurs, option Pro, heures, ticket),
    // de Radar (verrous de Radar Auto, achat réel, délai 3-D Secure) et de Track (lecture en direct, analyse
    // d'un vendeur). Aucun navigateur dans l'API : `cloud`, `radar` et `track` restent absents (sauf
    // injection par les tests), seul le worker lit et achète.
    // Studio : dépassement des photos portées fermé par défaut, 0,25 € la photo (proposition), file de nuit 22 h – 6 h.
    // Opérateurs Selio (Selio Admin) : rôles « tech » et « business », relus à chaque requête.
    operators: overrides.operators ?? operatorsConfig(env),
    // « Parler à un conseiller » : SUPPORT_EMAILS, sinon les opérateurs « tech » ; lien vers Selio Admin si connu.
    support: overrides.support ?? { emails: supportEmails(env), adminUrl: env.ADMIN_WEB_URL ?? null },
    // Recherche sur internet (Groq) : seulement avec GROQ_API_KEY.
    webSearch: overrides.webSearch ?? { ...(env.GROQ_API_KEY ? { apiKey: env.GROQ_API_KEY } : {}), model: env.WEB_SEARCH_MODEL, baseUrl: env.WEB_SEARCH_BASE_URL, dailyLimit: env.WEB_SEARCH_DAILY_LIMIT, fallbackModels: env.WEB_SEARCH_FALLBACK_MODELS.split(",").map((m) => m.trim()).filter(Boolean) },
    // Multi-canal (D67) : API officielle Etsy seulement avec ETSY_API_KEY (clé de l'application, côté serveur) ;
    // sans elle, aucun appel à Etsy et les retraits Etsy restent des tâches manuelles. Les tests injectent un faux.
    channels: overrides.channels ?? { etsy: etsyApiFromEnv(process.env) },
    config: overrides.config ?? { ...cloudServicesConfig(env), ...radarServicesConfig(env), ...trackServicesConfig(env), ...studioServicesConfig(env), ...referralServicesConfig(env), ...(env.REAL_TESTS_ORG_IDS.length ? { realTestsOrgIds: [...env.REAL_TESTS_ORG_IDS] } : {}) },
    // Modèle de prix : chargé depuis `price_models` (jamais entraîné ici) ; les tests injectent le leur.
    pricing: overrides.pricing ?? createApiPricingServices(now),
    // Photos portées : AUCUN fournisseur choisi (décision d'Ibrahim) ; « noop » refuse proprement, « mock » pour les
    // tests. L'API ne produit rien (le worker traite la file la nuit), elle enregistre seulement le fournisseur prévu.
    wornPhotos: overrides.wornPhotos ?? wornPhotos.createWornPhotoProvider(env.WORN_PHOTO_PROVIDER, { production: env.NODE_ENV === "production" }),
    ...(push ? { push } : {}),
    ...(overrides.radar ? { radar: overrides.radar } : {}),
    ...(overrides.track ? { track: overrides.track } : {}),
    // Studio : lecture des photos (modèle 1, sinon prise sur `ai`), photos stockées lues par leur clé (branché
    // dans buildServer avec le stockage), aucun réducteur d'image côté serveur (une photo trop grande est refusée).
    ...(overrides.studio ? { studio: overrides.studio } : {}),
  };
}

export interface BuildServerOptions {
  /** Rechargement du modèle de prix actif (ms) : toutes les heures par défaut ; 0 = jamais (tests). */
  priceModelRefreshMs?: number;
}

export async function buildServer(env: ApiEnv, overrides: Partial<Services> = {}, options: BuildServerOptions = {}): Promise<BuiltServer> {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      // Journalisation sans contenu sensible : cookies, autorisations et corps ne sont jamais loggés.
      redact: { paths: ["req.headers.cookie", "req.headers.authorization", "req.headers['x-health-token']", "res.headers['set-cookie']"], censor: "[masqué]" },
      // Le ticket de la fenêtre de connexion du Cloud (?ticket=…) n'apparaît jamais dans les journaux.
      serializers: {
        req: (req: FastifyRequest) => ({ method: req.method, url: maskSecretsInUrl(req.url), host: req.host, remoteAddress: req.ip, remotePort: req.socket?.remotePort }),
      },
      ...(env.NODE_ENV === "development" ? { transport: { target: "pino-pretty", options: { translateTime: "HH:MM:ss", ignore: "pid,hostname" } } } : {}),
    },
    trustProxy: env.TRUST_PROXY,
    bodyLimit: 2 * 1024 * 1024,
  });
  // Les services sont construits après l'application : le fournisseur d'email journalise via app.log.
  const services = buildServices(env, overrides, app.log);
  for (const n of startupNotices(env)) app.log[n.level](n.message);
  const queues = createQueues(env.REDIS_URL, { warn: (m) => app.log.warn(m) });
  // Stockage des photos (S3 / MinIO) : null tant que STORAGE_ENDPOINT est absent, la route répond alors 503.
  const storage = createStorageClient(loadStorageConfig(env), services.now);
  // Studio : photos envoyées par clé de stockage (`org/<org>/studio-photo/…`) lues par l'API avec une URL signée courte.
  if (storage && !services.studio?.photos) services.studio = { ...services.studio, photos: new StoragePhotoStore(storage) };
  // CORS_ORIGINS, plus le site Selio Admin (ADMIN_WEB_URL) : même API pour les deux sites.
  const origins = allowedOrigins(env);

  await app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: "same-site" } });
  await app.register(cors, { origin: origins, credentials: true, methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"] });
  await app.register(cookie);
  await app.register(rateLimit, { global: true, max: 300, timeWindow: "1 minute", allowList: [], keyGenerator: (req) => req.ip });
  // WebSocket de la fenêtre de connexion du Cloud : messages d'entrée courts (4 Kio au plus).
  await app.register(websocket, { options: { maxPayload: 4096 } });
  // Session : rôle d'opérateur recalculé depuis la configuration à chaque requête, compte « bloqué » refusé.
  await app.register(authPlugin, { services });
  // Rôles d'équipe : contributeur photos limité à sa liste de routes, finances masquées pour qui ne les voit pas.
  await app.register(rolesPlugin);
  // Bêta : mois terminé sans moyen de paiement → actions métier refusées (402 beta_ended), lectures permises.
  await app.register(betaGatePlugin, { services });
  // Anti double envoi des actions sensibles (paiement, achat, inscription, création) : `config.doubleSubmit` par route.
  await app.register(doubleSubmitPlugin, { services, windowMs: env.DOUBLE_SUBMIT_WINDOW_MS });
  // Corps JSON : listes trop longues, trop de valeurs ou trop d'imbrication refusées AVANT la validation par schéma
  // (épuisement de mémoire de zod sur les grandes listes, voir lib/json-guard.ts).
  app.addHook("preValidation", async (req, reply) => {
    // Seulement un corps JSON (objet ou liste) : une photo envoyée (Buffer) ou un CSV (texte) n'est jamais parcouru.
    if (!isJsonContainer(req.body)) return;
    const verdict = checkJsonShape(req.body);
    if (!verdict.ok) return reply.status(413).send({ error: { code: "payload_too_large", message: JSON_GUARD_MESSAGES[verdict.reason] } });
  });
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler((req, reply) => reply.status(404).send({ error: { code: "not_found", message: `Route inconnue : ${req.method} ${req.url}` } }));

  // Inscription : le drapeau `users.is_operator` reste posé pour OPERATOR_EMAILS (compatibilité, rôle « tech »).
  const operatorEmails = services.operators?.tech ?? [];

  await app.register(authRoutes, { cookieSecure: env.COOKIE_SECURE, operatorEmails });
  await app.register(orgRoutes);
  await app.register(itemRoutes);
  await app.register(mcpRoutes);
  // Selio Manager : journal d'activité et raccourcis de l'utilisateur.
  await app.register(activityRoutes);
  await app.register(customerRoutes);
  await app.register(conversationRoutes);
  await app.register(orderRoutes);
  await app.register(analyticsRoutes);
  await app.register(automationRoutes);
  await app.register(stockRoutes);
  // Négociation avancée (limites de Vinted, situations, lots) et migration depuis un autre outil (sans connexion à celui-ci).
  await app.register(negotiationRoutes);
  await app.register(migrationRoutes);
  // Reprise d'un achat après la validation 3-D Secure : le navigateur tenu ouvert vit dans le worker (file « selio-radar »).
  await app.register(radarRoutes, { radarQueue: queues.queues.get(RADAR_QUEUE) ?? null });
  await app.register(connectionRoutes);
  await app.register(stockSyncRoutes);
  await app.register(aiRoutes, { healthToken: env.AI_HEALTH_TOKEN });
  await app.register(billingRoutes);
  await app.register(miscRoutes, { queues: queues.stats, redisPing: queues.ping, version: API_VERSION });
  // Relais des photos par Netlify : vérification des tickets à usage unique (sans session).
  aiRelayRoutes(app, aiRelayTickets(env.REDIS_URL)?.consume ?? null);
  await app.register(extRoutes);
  await app.register(extToolsRoutes);
  await app.register(studioRoutes);
  await app.register(helpRoutes);
  await app.register(uploadsRoutes, { storage });
  // Stockage local (sans S3) : photos reçues et servies par l'API, liens signés (/api/storage/…).
  await app.register(storageLocalRoutes, { storage });
  // Selio Cloud : la fenêtre de connexion exige CLOUD_ENABLED et Redis (relais vers le worker).
  const loginQueue = queues.queues.get(CLOUD_LOGIN_QUEUE);
  const cloudRelay = env.CLOUD_ENABLED && env.REDIS_URL && loginQueue ? createRedisCloudRelay(env.REDIS_URL, loginQueue, { warn: (m) => app.log.warn(m) }) : null;
  await app.register(cloudRoutes, { enabled: env.CLOUD_ENABLED, relay: cloudRelay, activeHours: env.CLOUD_ACTIVE_HOURS, allowedOrigins: origins });
  // Selio Bot : synthèse des automatisations qui agissent pour le revendeur et « Tout arrêter » (coupe-circuit de l'organisation).
  await app.register(botRoutes, { cloudServerEnabled: env.CLOUD_ENABLED && cloudRelay !== null, cloudActiveHours: env.CLOUD_ACTIVE_HOURS });
  // Notifications de la PWA (clé publique VAPID seulement ; la clé privée ne quitte jamais le serveur).
  const vapid = loadVapidConfig(env);
  await app.register(pushRoutes, { publicKey: vapid?.publicKey ?? null });
  // Selio Track (statistiques seulement ; aucune page lue ici) et estimation des prix.
  await app.register(trackRoutes, { liveEnabled: services.config?.trackLiveEnabled === true });
  // Export / import des filtres (Selio Bot, Selio Track) et actions groupées.
  await app.register(filtersRoutes);
  await app.register(pricingRoutes, { maintenanceQueue: queues.queues.get(MAINTENANCE_QUEUE) ?? null, minReferences: env.PRICING_MIN_REFERENCES });
  // Administration de la base des références de tailles (Studio) : import CSV / JSON par un opérateur, sans donnée personnelle.
  await app.register(adminRoutes);
  // Parrainage (404 tant que REFERRAL_ENABLED est faux) et Selio Comptes (checklists et textes, aucune action sur Vinted).
  await app.register(referralRoutes);
  // Offres commerciales : bandeau public (sans session), code promo, administration par l'équipe Selio.
  await app.register(offerRoutes);
  // Bêta (code BETA2026SELIO) : état de l'accès, écran de bienvenue vu, vérification d'un code à l'inscription.
  await app.register(betaRoutes);
  await app.register(comptesRoutes);
  // Selio Admin : croissance, comptes, qualification, accès offert, prolongation d'essai (opérateurs business et tech).
  await app.register(adminAccountsRoutes);
  // Selio Admin › Tests réels : batterie de bout en bout exécutée par le worker (opérateur technique seulement).
  await app.register(adminRealTestsRoutes, { maintenanceQueue: queues.queues.get(MAINTENANCE_QUEUE) ?? null, flags: { heavyActions: env.CLOUD_HEAVY_ACTIONS, trackLive: env.TRACK_LIVE_ENABLED, cloudEnabled: env.CLOUD_ENABLED } });
  // Capacités du serveur (public) : l'application affiche « En cours d'activation » pour ce qui n'est pas branché.
  await app.register(capabilitiesRoutes, { trackLive: services.config?.trackLiveEnabled === true, cloud: env.CLOUD_ENABLED });

  // Modèle de prix actif : chargé au démarrage (jamais bloquant), puis rechargé toutes les heures (nouvel
  // entraînement du worker le dimanche).
  await refreshPriceModel(services, app.log);
  const refreshEvery = options.priceModelRefreshMs ?? PRICE_MODEL_REFRESH_MS;
  const stopPriceRefresh = refreshEvery > 0 ? schedulePriceModelRefresh(services, app.log, refreshEvery) : () => {};

  app.addHook("onClose", async () => {
    stopPriceRefresh();
    await cloudRelay?.close();
    await queues.close();
    await services.db.close();
  });
  return { app, services, queues, cloudRelay };
}
