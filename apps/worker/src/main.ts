import { access, constants } from "node:fs/promises";
import { Queue, Worker, type Job } from "bullmq";
import IORedis from "ioredis";
import { randomBytes } from "node:crypto";

/**
 * Ticket du relais des photos par Netlify (AI_VISION_PROVIDER=relay) : même format que l'API (apps/api/src/ai-relay.ts),
 * rangé dans Redis 2 minutes, consommé par la vérification de la fonction Netlify.
 */
function relayTicket(redisUrl: string): () => Promise<string> {
  let redis: IORedis | null = null;
  return async () => {
    const ticket = randomBytes(32).toString("base64url");
    await (redis ??= new IORedis(redisUrl, { maxRetriesPerRequest: 2 })).set(`selio:ai-relay:${ticket}`, "1", "EX", 120);
    return ticket;
  };
}
import pino from "pino";
import { BrowserSlots, PlaywrightRunner, PurchaseRunner, RadarReader, probeChromium, sweepStaleProfiles, type CloudLogger } from "@selio/cloud";
import { createAIService } from "@selio/ai";
import { EtsyClient, createPaymentProvider, etsyConfigFromEnv, isExplicitSimulated, loadPaymentConfig, paymentStartupNotices, resolvePaymentMode } from "@selio/connectors";
import { Db, SecretBox, createPool } from "@selio/db";
import { pricing, referralConfigFromEnv, supervision, wornPhotos, type Services, type WornRunSummary } from "@selio/core";
import { createEmailProvider, emailStartupWarnings, loadEmailConfig } from "@selio/email";
import { StorageObjectStore, createStorageClient, loadStorageConfig } from "@selio/storage";
import { cloudDrainMs, cloudLoginConcurrency, cloudProfileMaxAgeMs, cloudRunnable, cloudServicesConfig, disabledSchedules, loadEnv, maintenanceSchedules, radarBrowsingMaxMs, radarServicesConfig, studioServicesConfig, supervisionServicesConfig, supervisionTargets, trackServicesConfig, wornOverageCents } from "./config";
import { CLOUD_LOGIN_JOB, CLOUD_LOGIN_QUEUE, CloudTickRunner, RunnerCloudExecutor, cloudLoginTask, cloudTick, createRedisLoginBus } from "./cloud";
import { WebPushSender, loadVapidConfig } from "./push";
import { CloudOffRadarReader, CloudPurchaseAdapter, CloudRadarReader, PageRateLimiter, RADAR_QUEUE, RADAR_RESUME_JOB, SingleFlight, alertsTick, radarAutoTick, radarResumeTask, radarTick, type AlertsTickSummary, type RadarAutoTickSummary, type RadarTickSummary } from "./radar";
import { automationTick, connectorSyncTick, followUpEmailsTick, processJobs, renewSubscriptions, retentionTick, stockAutopilotTick, stockSyncTick, supervisionTickTask, type SupervisionTaskSummary } from "./tasks";
import { createPricingServices } from "./pricing";
import { CloudTrackReader, TRACK_TICK_BUDGET_MINUTES, pricingReferencesTick, pricingTrainTask, trackTick, type PricingTrainSummary, type TrackTickSummary } from "./track";
import { studioWornTick } from "./studio";
import { REAL_TESTS_RESUME_JOB, REAL_TESTS_RUN_JOB, RealTestsRunner, realTestsDeps } from "./real-tests";

/**
 * Worker Selio : tâches planifiées et traitements asynchrones (BullMQ/Redis).
 * - Chaque tick est un job répétable BullMQ (idempotent : un seul job par cadence).
 * - Les tâches métier sont persistées dans la table `jobs` (état observable,
 *   clé d'idempotence, tentatives) ; BullMQ ne sert qu'au déclenchement.
 */
async function main() {
  const env = loadEnv();
  const log = pino({ level: env.LOG_LEVEL, ...(env.NODE_ENV === "development" ? { transport: { target: "pino-pretty", options: { translateTime: "HH:MM:ss", ignore: "pid,hostname" } } } : {}) });
  // Paiement (Stripe) et emails : mêmes variables que l'API ; sans clé, les échéances sont lues mais aucun débit n'est tenté.
  const paymentConfig = loadPaymentConfig(env);
  const emailConfig = loadEmailConfig(env);
  // Paiement simulé (PAYMENT_MODE, ou Stripe pas encore configuré) : aucun débit, fin d'essai « en attente du paiement ».
  const paymentMode = resolvePaymentMode(env, paymentConfig);
  for (const n of paymentStartupNotices(paymentConfig, env.NODE_ENV, paymentMode, { explicitSimulated: isExplicitSimulated(env) })) log[n.level](n.message);
  for (const m of emailStartupWarnings(emailConfig, env.NODE_ENV)) log.warn(m);
  const etsyConfig = etsyConfigFromEnv(process.env);
  const services: Services = {
    db: new Db(createPool(env.DATABASE_URL, { max: 5 })),
    ai: createAIService({ config: env, allowFallback: env.ALLOW_AI_FALLBACK, logger: log, issueRelayTicket: relayTicket(env.REDIS_URL) }),
    secrets: new SecretBox(env.SECRETS_ENCRYPTION_KEY),
    now: () => new Date(),
    allowAiFallback: env.ALLOW_AI_FALLBACK,
    version: "0.1.0",
    email: createEmailProvider(emailConfig, { logger: log }),
    publicWebUrl: env.PUBLIC_WEB_URL,
    payments: createPaymentProvider(paymentConfig, { logger: log }),
    billing: { franchiseTva: env.FRANCHISE_TVA, paymentMode },
    // Parrainage : même lecture que l'API (seul « true » ouvre) ; le premier prélèvement après l'essai passe ici.
    config: { ...cloudServicesConfig(env), ...radarServicesConfig(env), ...trackServicesConfig(env), ...studioServicesConfig(env), ...referralConfigFromEnv(process.env), ...(env.REAL_TESTS_ORG_IDS.length ? { realTestsOrgIds: [...env.REAL_TESTS_ORG_IDS] } : {}) },
    // Photos portées : AUCUN fournisseur choisi (décision d'Ibrahim) ; « noop » refuse proprement, « mock » (tests) jamais en production.
    wornPhotos: wornPhotos.createWornPhotoProvider(env.WORN_PHOTO_PROVIDER, { production: env.NODE_ENV === "production" }),
    // Supervision : destinataires (OPERATOR_EMAILS), seuil de 3 échecs, rappel toutes les 60 min (réglables).
    supervision: supervisionServicesConfig(env),
    // Multi-canal (D67) : API officielle Etsy seulement si l'application Etsy est configurée (ETSY_API_KEY).
    channels: { etsy: etsyConfig ? new EtsyClient(etsyConfig) : null },
  };
  log.info(
    { provider: services.wornPhotos!.name, nightWindow: `${env.WORN_NIGHT_WINDOW.startHour}-${env.WORN_NIGHT_WINDOW.endHour}`, timezone: env.WORN_NIGHT_TIMEZONE, overage: env.WORN_OVERAGE_ENABLED, overageCents: wornOverageCents(env), ocr: env.OLLAMA_OCR_MODEL ?? null },
    services.wornPhotos!.name === "noop" ? `Studio : photos portées sans fournisseur (${wornPhotos.NO_WORN_PROVIDER_MESSAGE}) ; OCR d'essai ${env.OLLAMA_OCR_MODEL ? "configuré (second recours)" : "non configuré (facultatif)"}` : "Studio : photos portées par le fournisseur de TEST « mock » (aucune image produite)",
  );
  // Stockage des photos (S3 / MinIO, mêmes variables que l'API) : le worker ne lit pas de photo, il efface celle
  // d'une demande de photo portée refusée, en échec, interrompue ou purgée (jamais une photo d'article). Sans
  // STORAGE_ENDPOINT, rien n'est effacé et la rétention le dit.
  const storage = createStorageClient(loadStorageConfig(process.env), services.now);
  if (storage) services.studio = { photos: new StorageObjectStore(storage) };
  else log.warn("Stockage des photos non configuré (STORAGE_ENDPOINT absent) : les photos des demandes de photo portée refusées ou purgées ne sont pas effacées du stockage.");
  // Modèle de prix (§5.10) : entraîneur et chargeur de @selio/pricing ; le modèle actif est chargé plus bas.
  // Entraînement dans un fil séparé (boucle d'événements libre), arrêté au-delà de PRICING_TRAIN_MAX_MS.
  services.pricing = createPricingServices(() => services.now(), {
    maxMs: env.PRICING_TRAIN_MAX_MS,
    onReport: (r) => log.info(r, r.insufficient ? "prix : entraînement refusé (pas assez de ventes avant le mois de test)" : "prix : rapport d'entraînement"),
  });
  // Notifications Web Push (alertes Radar) : sans clés VAPID, les alertes restent en file.
  const vapid = loadVapidConfig(env);
  if (vapid) services.push = new WebPushSender(vapid);
  log.info({ push: Boolean(vapid), radarAuto: env.RADAR_AUTO_ENABLED, realPurchase: env.RADAR_AUTO_ENABLED && env.RADAR_REAL_PURCHASE, maxPagesPerMinute: env.RADAR_MAX_PAGES_PER_MINUTE_GLOBAL }, vapid ? "Radar : notifications Web Push activées" : "Radar : notifications Web Push désactivées (clés VAPID absentes) — alertes laissées en file");
  if (env.RADAR_AUTO_ENABLED) log.warn({ orgs: env.RADAR_AUTO_ORG_IDS.length }, "Radar Auto OUVERT côté serveur (RADAR_AUTO_ENABLED=true), réservé aux comptes de l'équipe ; achat réel " + (env.RADAR_REAL_PURCHASE ? "ouvert" : "fermé (essai à blanc, D11)"));

  // Selio Cloud : un seul runner Playwright, des créneaux de navigateurs partagés entre les actions
  // et les fenêtres de connexion (CLOUD_MAX_BROWSERS, dont au plus CLOUD_MAX_BROWSERS - 1 pour les
  // fenêtres). Sans CLOUD_ENABLED ni Chromium, ou si Chromium ne démarre pas avec son bac à sable : désactivé.
  let runner: PlaywrightRunner | null = null;
  let cloudLog: CloudLogger | null = null;
  if (cloudRunnable(env)) {
    const chromiumOk = await access(env.CLOUD_CHROMIUM_PATH!, constants.X_OK).then(() => true, () => false);
    // Le worker est seul sur CLOUD_PROFILE_DIR : au démarrage, tout dossier de travail restant vient
    // d'un processus arrêté (quel que soit son âge) et est supprimé.
    const swept = await sweepStaleProfiles(env.CLOUD_PROFILE_DIR, 0);
    const probe = chromiumOk ? await probeChromium({ chromiumPath: env.CLOUD_CHROMIUM_PATH!, sandbox: env.CLOUD_CHROMIUM_SANDBOX, workBaseDir: env.CLOUD_PROFILE_DIR }) : null;
    if (!chromiumOk) {
      log.warn({ path: env.CLOUD_CHROMIUM_PATH }, "Cloud désactivé : CLOUD_CHROMIUM_PATH n'est pas un exécutable");
    } else if (!probe?.ok) {
      log.error({ reason: probe?.reason }, `Cloud désactivé : ${probe?.message ?? "Chromium indisponible"}`);
    } else {
      if (!env.CLOUD_CHROMIUM_SANDBOX) log.warn({}, "Cloud : bac à sable de Chromium DÉSACTIVÉ (développement seulement, refusé en production)");
      // Journal du runner : type d'action, code, hôte — jamais de session ni d'événement clavier.
      cloudLog = { info: (m, d) => log.info(d ?? {}, m), warn: (m, d) => log.warn(d ?? {}, m) };
      runner = new PlaywrightRunner({
        chromiumPath: env.CLOUD_CHROMIUM_PATH!,
        headless: env.CLOUD_HEADLESS,
        actionTimeoutMs: env.CLOUD_ACTION_TIMEOUT_MS,
        loginTimeoutMs: env.CLOUD_LOGIN_TIMEOUT_MS,
        // Créneaux partagés : actions du Cloud, fenêtres de connexion, pages lues et achats de Radar.
        maxBrowsers: new BrowserSlots(env.CLOUD_MAX_BROWSERS),
        heavyActions: env.CLOUD_HEAVY_ACTIONS,
        sandbox: env.CLOUD_CHROMIUM_SANDBOX,
        // Dossiers de travail de Radar (lecture de page, achat) : même dossier, même balayage.
        profileBaseDir: env.CLOUD_PROFILE_DIR,
        // Un navigateur d'achat peut attendre la validation 3-D Secure du client (CLOUD_3DS_TIMEOUT_MS).
        maxBrowsingMs: radarBrowsingMaxMs(env),
        logger: cloudLog,
      });
      log.info(
        { maxBrowsers: env.CLOUD_MAX_BROWSERS, loginWindows: cloudLoginConcurrency(env.CLOUD_MAX_BROWSERS), heavyActions: env.CLOUD_HEAVY_ACTIONS, activeHours: env.CLOUD_ACTIVE_HOURS, sandbox: env.CLOUD_CHROMIUM_SANDBOX, chromium: probe.version, swept },
        "Cloud activé (50 navigateurs simultanés : hypothèse à mesurer)",
      );
    }
  } else {
    log.info({}, "Cloud désactivé (CLOUD_ENABLED=true et CLOUD_CHROMIUM_PATH requis)");
  }
  const executor = runner ? new RunnerCloudExecutor(runner, env.CLOUD_PROFILE_DIR) : null;

  // Selio Radar : lecture en direct et achat par le même navigateur (mêmes créneaux que le Cloud), depuis
  // le compte Achat seulement (vérifié par le cœur). Sans Cloud : seules les recherches du simulateur sont lues.
  // Plafond global de pages par minute de la machine : lectures ET pages ouvertes par les achats.
  const limiter = new PageRateLimiter(env.RADAR_MAX_PAGES_PER_MINUTE_GLOBAL);
  const purchases = runner
    ? new CloudPurchaseAdapter(
        new PurchaseRunner({
          opener: runner,
          // Verrou serveur repris par le navigateur : sans RADAR_AUTO_ENABLED ET RADAR_REAL_PURCHASE, essai à blanc seulement (D11).
          realPurchaseAllowed: env.RADAR_AUTO_ENABLED && env.RADAR_REAL_PURCHASE,
          threeDsTimeoutMs: env.CLOUD_3DS_TIMEOUT_MS,
          purchaseTimeoutMs: env.RADAR_PURCHASE_TIMEOUT_MS,
          ...(cloudLog ? { logger: cloudLog } : {}),
        }),
        log,
        limiter,
        () => services.now(),
      )
    : null;
  services.radar = runner
    ? { reader: new CloudRadarReader(new RadarReader({ fetcher: runner, pageBudgetMs: env.RADAR_PAGE_BUDGET_MS, ...(cloudLog ? { logger: cloudLog } : {}) }), log), ...(purchases ? { purchaser: purchases } : {}) }
    : { reader: new CloudOffRadarReader() };
  // Selio Track : pages PUBLIQUES du catalogue (aucune session), seulement si TRACK_LIVE_ENABLED et que le Cloud
  // tourne (mêmes créneaux de navigateurs) ; sinon le simulateur (données de démonstration).
  if (env.TRACK_LIVE_ENABLED && runner) {
    services.track = { reader: new CloudTrackReader(new RadarReader({ fetcher: runner, pageBudgetMs: env.RADAR_PAGE_BUDGET_MS, ...(cloudLog ? { logger: cloudLog } : {}) }), log) };
    log.warn({ maxPagesPerMinute: env.TRACK_MAX_PAGES_PER_MINUTE, intervalMinutes: env.TRACK_READ_INTERVAL_MINUTES }, "Track : lecture en direct des pages publiques OUVERTE (TRACK_LIVE_ENABLED=true) — ouverture progressive : pause, puis paliers de pages par minute");
  } else if (env.TRACK_LIVE_ENABLED) {
    log.warn({}, "Track : TRACK_LIVE_ENABLED=true mais Selio Cloud est désactivé — le simulateur reste la source (données de démonstration)");
  } else {
    log.info({ intervalMinutes: env.TRACK_READ_INTERVAL_MINUTES }, "Track : simulateur (données de démonstration), lecture en direct fermée");
  }
  // Plafond de pages par minute propre à Track ; ses pages comptent aussi dans celui de la machine (Radar).
  const trackLimiter = new PageRateLimiter(env.TRACK_MAX_PAGES_PER_MINUTE);
  // Un passage (toutes les 15 min) lit au rythme réglé pendant 12 min au plus : TRACK_MAX_PAGES_PER_MINUTE × 12
  // empreintes, en attendant une place dans le plafond de Track plutôt que de s'arrêter à la dixième page.
  const trackTicks: SingleFlight<TrackTickSummary> = new SingleFlight("track.tick", () => trackTick(services, log, { limiter: trackLimiter, machineLimiter: limiter, shouldStop: () => trackTicks.stopping, limit: env.TRACK_MAX_PAGES_PER_MINUTE * TRACK_TICK_BUDGET_MINUTES, maxWaitMs: TRACK_TICK_BUDGET_MINUTES * 60_000 }), log, (r) => {
    if (r.reads || r.blocked || r.errors || r.paused) log.info({ name: "track.tick", ...r }, "track : passage");
  });
  // Entraînement du modèle de prix : un seul à la fois (planning du dimanche ou demande d'un opérateur).
  const trainings: SingleFlight<PricingTrainSummary> = new SingleFlight("pricing.train", () => pricingTrainTask(services, log, { minReferences: env.PRICING_MIN_REFERENCES }), log);
  // Modèle actif chargé au démarrage (Studio, Radar et Track l'utilisent aussi dans le worker).
  await pricing.refreshActiveModel(services).then(
    (m) => log.info({ version: m?.version ?? null, synthetic: m?.synthetic ?? false }, m ? "prix : modèle actif chargé" : "prix : modèle non entraîné (comparables seuls)"),
    (err: unknown) => log.warn({ error: err instanceof Error ? err.message.slice(0, 200) : "Error" }, "prix : modèle actif illisible (comparables seuls)"),
  );
  const radarTicks: SingleFlight<RadarTickSummary> = new SingleFlight("radar.tick", () => radarTick(services, log, { liveEnabled: runner !== null, limiter, concurrency: env.CLOUD_MAX_BROWSERS, shouldStop: () => radarTicks.stopping, purchases }), log, (r) => {
    if (r.liveReads || r.demoReads || r.blocked || r.errors || r.expired3ds) log.info({ name: "radar.tick", ...r }, "radar : passage");
  });
  const alertTicks: SingleFlight<AlertsTickSummary> = new SingleFlight("alerts.send", () => alertsTick(services, log), log, (r) => {
    if (r.sent || r.failed || r.expired || r.errors) log.info({ name: "alerts.send", ...r }, "alertes : passage");
  });
  const autoTicks: SingleFlight<RadarAutoTickSummary> = new SingleFlight("radar.auto", () => radarAutoTick(services, log, { shouldStop: () => autoTicks.stopping }), log, (r) => {
    if (r.bought || r.awaiting3ds || r.errors) log.info({ name: "radar.auto", ...r }, "radar auto : passage");
  });
  // Photos portées (la nuit) : passage lancé sans retenir la file, un seul à la fois ; l'arrêt du worker n'en
  // prend plus de nouvelle (la demande en cours se termine, une demande interrompue est close au passage suivant).
  const wornStop = new AbortController();
  const wornTicks: SingleFlight<WornRunSummary & { provider: string }> = new SingleFlight("studio.worn", () => studioWornTick(services, log, { signal: wornStop.signal }), log);
  // Supervision : /api/health et /api/ai/health (avec AI_HEALTH_TOKEN) de PUBLIC_API_URL, ou SUPERVISION_TARGETS.
  const watched = supervisionTargets(env);
  const operatorCount = services.supervision!.operatorEmails!.length;
  log.info(
    { targets: watched.map((t) => t.name), operators: operatorCount, push: Boolean(vapid), emailDelivers: services.email?.delivers !== false, heartbeat: Boolean(env.SUPERVISION_HEARTBEAT_URL) },
    "supervision : cibles contrôlées chaque minute",
  );
  // Aucun canal utilisable (email « noop » sans clés VAPID, OPERATOR_EMAILS vide) : dit explicitement au démarrage.
  for (const w of supervision.supervisionChannelWarnings({ operatorEmails: operatorCount, emailDelivers: services.email?.delivers !== false, push: Boolean(vapid), heartbeat: Boolean(env.SUPERVISION_HEARTBEAT_URL) })) log.warn({}, w);
  if (!env.AI_HEALTH_TOKEN && !env.SUPERVISION_TARGETS.length) log.warn({}, "supervision : AI_HEALTH_TOKEN absent, /api/ai/health n'est pas contrôlée");
  const supervisionTicks: SingleFlight<SupervisionTaskSummary> = new SingleFlight("supervision.tick", () => supervisionTickTask(services, log, { targets: watched, heartbeatUrl: env.SUPERVISION_HEARTBEAT_URL }), log, (r) => {
    if (r.down || r.alerts || r.reminders || r.recovered || r.heartbeat === "failed") log.info({ name: "supervision.tick", ...r }, "supervision : passage");
  });
  const profiles = { baseDir: env.CLOUD_PROFILE_DIR, maxAgeMs: cloudProfileMaxAgeMs(env) };
  const cloudTicks: CloudTickRunner = new CloudTickRunner(() => cloudTick(services, log, { executor, concurrency: env.CLOUD_MAX_BROWSERS, shouldStop: () => cloudTicks.stopping, profiles }), log);
  const connection = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });
  connection.on("error", (e) => log.warn({ err: e }, "redis"));

  const maintenance = new Queue("selio-maintenance", { connection });
  for (const s of maintenanceSchedules(env)) {
    // Un seul planning par nom : upsert idempotent (BullMQ Job Scheduler), cron ou intervalle (radar.tick : 30 s).
    const repeat = "every" in s ? { every: s.every } : { pattern: s.pattern };
    await maintenance.upsertJobScheduler(s.name, repeat, { name: s.name, data: {}, opts: { removeOnComplete: 100, removeOnFail: 100 } });
  }
  // Radar Auto fermé : son planning d'un démarrage précédent est retiré.
  for (const name of disabledSchedules(env)) await maintenance.removeJobScheduler(name).catch(() => false);

  // Tests réels de Selio Admin : batterie lancée par l'API, exécutée hors de la file (une à la fois), mêmes
  // navigateurs, plafonds de pages et garde-fous que le Cloud et Track.
  const realTestsReader = runner ? new RadarReader({ fetcher: runner, pageBudgetMs: env.RADAR_PAGE_BUDGET_MS, ...(cloudLog ? { logger: cloudLog } : {}) }) : null;
  const realTestsRunner = new RealTestsRunner(services, () => realTestsDeps({
    env, processEnv: process.env, storage,
    redisPing: async () => { const t0 = Date.now(); await connection.ping(); return Date.now() - t0; },
    executor, reader: realTestsReader, limiters: [trackLimiter, limiter],
  }), log, maintenance);
  const worker = new Worker(
    "selio-maintenance",
    async (job: Job) => {
      const started = Date.now();
      let result: unknown;
      switch (job.name) {
        case "automation.tick": result = await automationTick(services, log); break;
        case "jobs.process": result = await processJobs(services, log); break;
        case "stock.autopilot": result = await stockAutopilotTick(services, log); break;
        case "emails.followup": result = await followUpEmailsTick(services, log); break;
        case "connector.sync": result = await connectorSyncTick(services, log); break;
        // Passages de Radar lancés sans retenir la file (un seul à la fois chacun ; ils journalisent leur bilan).
        case "radar.tick": result = radarTicks.trigger(); break;
        case "alerts.send": result = alertTicks.trigger(); break;
        case "radar.auto": result = env.RADAR_AUTO_ENABLED ? autoTicks.trigger() : { started: false }; break;
        case "retention.cleanup": result = await retentionTick(services, log); break;
        case "stock.sync": result = await stockSyncTick(services, log); break;
        case "billing.renew": result = await renewSubscriptions(services, log); break;
        // Passage du Cloud lancé sans retenir la file (un seul à la fois ; il journalise son bilan).
        case "cloud.tick": result = cloudTicks.trigger(); break;
        // Selio Track : passage lancé sans retenir la file (un seul à la fois ; il journalise son bilan).
        case "track.tick": result = trackTicks.trigger(); break;
        case "pricing.references": result = await pricingReferencesTick(services, log); break;
        // Entraînement (calcul long sur le processeur) : lancé sans retenir la file, un seul à la fois.
        case "pricing.train": result = trainings.trigger(); break;
        // Photos portées : file de nuit (rien n'est lancé hors de WORN_NIGHT_WINDOW).
        case "studio.worn": result = wornTicks.trigger(); break;
        // Supervision : passage lancé sans retenir la file (un seul à la fois ; délai borné par cible).
        case "supervision.tick": result = supervisionTicks.trigger(); break;
        // Tests réels de Selio Admin : batterie (et reprise différée du scénario complet), lancée sans retenir la file.
        case REAL_TESTS_RUN_JOB: result = realTestsRunner.trigger(String(job.data?.runId ?? "")); break;
        case REAL_TESTS_RESUME_JOB: result = realTestsRunner.resume(String(job.data?.runId ?? "")); break;
        default: log.warn({ name: job.name }, "tâche inconnue"); return null;
      }
      log.info({ name: job.name, result, ms: Date.now() - started }, "tâche terminée");
      return result;
    },
    { connection, concurrency: 1, lockDuration: 120_000 },
  );
  worker.on("failed", (job, err) => log.error({ name: job?.name, err }, "tâche en échec"));

  // Fenêtres de connexion du Cloud (job ajouté par l'API au POST login) : au plus CLOUD_MAX_BROWSERS - 1 à la
  // fois sur la machine (un créneau reste toujours aux actions), 2 par organisation (limite du cœur).
  const loginBus = createRedisLoginBus(env.REDIS_URL, log);
  const loginWorker = new Worker(
    CLOUD_LOGIN_QUEUE,
    async (job: Job) => {
      if (job.name !== CLOUD_LOGIN_JOB) return null;
      const id = typeof job.data?.loginSessionId === "string" ? job.data.loginSessionId : "";
      const r = await cloudLoginTask(services, { runner, bus: loginBus, profileBaseDir: env.CLOUD_PROFILE_DIR, loginTimeoutMs: env.CLOUD_LOGIN_TIMEOUT_MS }, id, log);
      return { outcome: r.outcome };
    },
    { connection, concurrency: cloudLoginConcurrency(env.CLOUD_MAX_BROWSERS), lockDuration: 120_000 },
  );
  loginWorker.on("failed", (job, err) => log.error({ name: job?.name, error: err.name }, "cloud : fenêtre de connexion en échec"));

  // Reprise d'un achat Radar Auto après la validation 3-D Secure (job ajouté par l'API) : le navigateur
  // tenu ouvert vit dans ce processus. Jamais retentée automatiquement (attempts: 1 côté API).
  const radarWorker = new Worker(
    RADAR_QUEUE,
    async (job: Job) => {
      if (job.name !== RADAR_RESUME_JOB) return null;
      return radarResumeTask(services, job.data, log);
    },
    { connection, concurrency: 2, lockDuration: 120_000 },
  );
  radarWorker.on("failed", (job, err) => log.error({ name: job?.name, error: err.name }, "radar : reprise en échec"));
  const health = await services.ai.health();
  log.info({ provider: health.provider, model: health.model, status: health.status }, `worker démarré · IA : ${health.message}`);

  const shutdown = async (signal: string) => {
    log.info(`arrêt (${signal})`);
    // Plus aucune nouvelle action Cloud ; celle en cours se termine (son résultat, et surtout un signal de
    // Vinted, est enregistré). Attente : CLOUD_ACTION_TIMEOUT_MS + marge (TimeoutStopSec / stop_grace_period
    // sont réglés au-delà, voir deploy/).
    cloudTicks.stop();
    radarTicks.stop();
    autoTicks.stop();
    alertTicks.stop();
    trackTicks.stop();
    trainings.stop();
    wornTicks.stop();
    supervisionTicks.stop();
    realTestsRunner.stop();
    wornStop.abort();
    await worker.close();
    // Fenêtres de connexion et reprises 3-D Secure : attente bornée (le client se reconnectera ; les fenêtres
    // restées ouvertes en base expirent, les dossiers de travail restants sont supprimés au prochain démarrage).
    await Promise.race([Promise.all([loginWorker.close(), radarWorker.close()]), new Promise((r) => setTimeout(r, 10_000))]);
    // Action Cloud, lecture ou achat Radar en cours : leur résultat (et surtout un signal de Vinted) est
    // enregistré. Attentes en parallèle, bornées par la plus longue (action ou achat + marge, sous 150 s).
    await Promise.all([
      cloudTicks.drain(cloudDrainMs(env.CLOUD_ACTION_TIMEOUT_MS)),
      radarTicks.drain(env.RADAR_PAGE_BUDGET_MS + 15_000),
      autoTicks.drain(env.RADAR_PURCHASE_TIMEOUT_MS + 15_000),
      alertTicks.drain(15_000),
      trackTicks.drain(env.RADAR_PAGE_BUDGET_MS + 15_000),
      trainings.drain(30_000),
      wornTicks.drain(30_000),
      supervisionTicks.drain(env.SUPERVISION_TIMEOUT_MS + 5_000),
      realTestsRunner.drain(30_000),
    ]);
    // Navigateurs tenus ouverts pour une validation 3-D Secure : fermés (les demandes expireront, avec alerte).
    await purchases?.closeAll();
    await loginBus.close();
    await maintenance.close();
    connection.disconnect();
    await services.db.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
