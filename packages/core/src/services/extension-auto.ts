import type { z } from "zod";
import { notifyTeam } from "./notifications";
import { VINTED_CONVERSATION_REF,
  CLOUD_CONSENT_VERSION, CLOUD_JITTER_MAX_MINUTES, CLOUD_JOB_MAX_AGE_HOURS, CLOUD_LOCK_STALE_MINUTES, CLOUD_MAX_ACTIONS_PER_HOUR, CLOUD_MIN_MINUTES_BETWEEN_ACTIONS,
  CLOUD_PAUSE_REASON_LABELS, CLOUD_RUN_CODE_LABELS, EXTENSION_AUTO_HOSTS, ITEM_CATEGORY_LABELS, ITEM_CONDITION_LABELS, extensionAutoReport, extensionAutoResumeInput, extensionAutoSetInput, extensionDeviceId, isVintedPauseReason, normalizeVintedHost, VINTED_PRICE_CHANGES_CLOSED_TEXT, VINTED_PRICE_CHANGES_OPEN,
  type CloudActionDetail, type CloudRunCode, type ExtensionAuto, type ExtensionAutoNext, type ExtensionSendOffer, type ExtensionAutomationStatus, type ExtensionAutoState, type ExtensionExpectedMember, type ExtensionPublishListing, type Job, type MarketplaceConnection,
} from "@selio/contracts";
import { repos, type Tx } from "@selio/db";
import { checkMessageDelay, inAccountScope, isAutomatable, isWithinSchedule, pacedDelay, renderTemplate } from "@selio/domain";
import { PLAN_QUOTAS } from "@selio/demo-data";
import { AppError, requireAction, withOrg, type OrgContext } from "../context";
import { deliveredMessages } from "./automation";
import { NOT_IN_DAILY_QUOTA, cloudActiveHours, cloudDayStart, cloudSettings, hasValidConsent, machinePausedUntil, notifyPaused } from "./cloud";
import { processInboxSnapshot, type InboxProcessResult } from "./cloud-inbox";
import { favoritesRelanceTx } from "./extension-tools";
import { ensureFullAutoTx } from "./full-auto";
import { effectiveLimitsTx, limitsContextFor } from "./negotiation";
import { pacingForConnectionTx } from "./pacing";

/**
 * Automatisation complète par l'extension (D64) : tant que le Chrome du vendeur est ouvert, l'extension
 * demande au serveur quoi faire (`nextAction`), l'exécute dans un onglet en arrière-plan, puis en rend compte
 * (`reportAction`). TOUTES les décisions sont prises ici, comme pour Selio Cloud :
 * - interrupteur activé par le client (accord courant obligatoire), un seul compte Vinted par navigateur, et
 *   POUR CE NAVIGATEUR seulement (identifiant de navigateur) : un autre Chrome de l'organisation ne reçoit rien ;
 * - compte Vinted attendu remis avec chaque lecture et chaque envoi : le script de page vérifie le membre
 *   connecté avant d'agir (autre compte → « wrong_account » : rien lu ni envoyé, pas de pause) ;
 * - arrêt global, accord courant, pause venue de Vinted (reprise acquittée par le client), coupe-circuit,
 *   heures actives, une action à la fois, plafond horaire (12), délai humain (3 min + 0 à 4 min), plafond
 *   du jour de l'offre pour les envois ; tâche de plus de 24 h écartée ;
 * - au moment d'envoyer : conversation du bon compte, ouverte, dernier message de l'acheteur, délai minimal
 *   entre deux messages ; texte préparé (brouillon de l'IA, texte de la règle, gabarit) jamais vide ;
 * - compte rendu : envoi confirmé → envoyé ; rien cliqué → tâche remise en file ; clic sans confirmation →
 *   échec, jamais renvoyé ; signal de Vinted → pause, email aux propriétaires, rien de retenté.
 * Lecture de la messagerie : même enregistrement que le Cloud (`processInboxSnapshot`, source « browser »).
 * Le journal (`cloud_actions`, source « browser ») ne porte que des comptes, jamais un texte ni un pseudo.
 */

const PAUSE_CODES: readonly CloudRunCode[] = ["captcha", "warning", "blocked", "rate_limited"];
/**
 * Pause venue d'un signal de Vinted (ou ancienne pause « interrompue ») : levée toute seule après ce délai, sans
 * acquittement (décision d'Ibrahim du 1er décembre 2026 : le vendeur n'a rien à faire). Une vraie vérification
 * réapparaît et remet en pause ; seule la pause demandée par le client (« client ») ne se lève jamais seule.
 * Réglable par EXTENSION_AUTO_RESUME_MINUTES (0 : jamais de reprise automatique).
 */
export const EXTENSION_AUTO_RESUME_MINUTES_DEFAULT = 20;
const autoResumeMinutes = (services: OrgContext["services"]): number => {
  const v = services.config?.extensionAutoResumeMinutes;
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : EXTENSION_AUTO_RESUME_MINUTES_DEFAULT;
};
/** « À fond » (EXTENSION_AUTO_FULL_SPEED) : aucun plafond ni délai humain ; l'extension revient toutes les 30 s. */
const fullSpeed = (services: OrgContext["services"]): boolean => services.config?.extensionAutoFullSpeed === true;
const FULL_SPEED_RETRY_MINUTES = 0.5;
const UNCERTAIN = "Résultat incertain : vérifiez dans Vinted avant de relancer.";

/** URL d'une page Vinted que l'extension sait lire (son script n'est présent que sur ces domaines). */
function extensionHost(host: unknown): string | null {
  const h = normalizeVintedHost(host) ?? "www.vinted.fr";
  const www = h.startsWith("www.") ? h : `www.${h}`;
  return (EXTENSION_AUTO_HOSTS as readonly string[]).includes(www) ? www : null;
}

/** Identifiant de navigateur valide, sinon null (jamais une erreur : une ancienne extension n'en envoie pas). */
export function deviceOf(raw: unknown): string | null {
  const parsed = extensionDeviceId.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Compte Vinted attendu dans le navigateur : identifiant de membre et pseudo enregistrés, sinon le nom du compte. */
export function expectedMemberOf(connection: Pick<MarketplaceConnection, "label" | "config">): ExtensionExpectedMember {
  const cfg = (connection.config ?? {}) as Record<string, unknown>;
  const memberId = typeof cfg.vintedMemberId === "string" && /^\d{1,20}$/.test(cfg.vintedMemberId) ? cfg.vintedMemberId : null;
  // Pseudo Vinted RÉEL seulement (relevé sur Vinted). Le nom du compte dans Selio n'est pas un pseudo : le comparer
  // refusait tout (« mauvais compte ») quand il différait. Rien de connu : le premier passage relève le membre.
  const handle = typeof cfg.displayHandle === "string" && cfg.displayHandle.trim() ? cfg.displayHandle.trim().slice(0, 100) : null;
  return { memberId, handle };
}

async function eligibleConnections(tx: Tx) {
  return (await repos.connections.list(tx)).filter((c) => c.provider === "vinted" && c.status !== "disconnected" && isAutomatable(c));
}

// ---------------------------------------------------------------- état, interrupteur, reprise

export async function autoState(ctx: OrgContext, deviceRaw?: unknown): Promise<ExtensionAutoState> {
  const device = deviceOf(deviceRaw);
  return withOrg(ctx, async (tx) => {
    const autos = new Map((await repos.extensionAutos.list(tx)).map((a) => [a.connectionId, a]));
    const cloud = new Map((await repos.cloudAccounts.list(tx)).map((a) => [a.connectionId, a]));
    return {
      consentCurrent: await hasValidConsent(tx),
      consentVersion: CLOUD_CONSENT_VERSION,
      intervalMinutes: cloudSettings(ctx.services).inboxSyncMinutes,
      connections: (await eligibleConnections(tx)).map((c) => {
        const a = autos.get(c.id);
        const cl = cloud.get(c.id);
        return {
          connectionId: c.id, label: c.label, enabled: a?.enabled ?? false, pausedReason: a?.pausedReason ?? null, pausedLabel: a?.pausedReason ? CLOUD_PAUSE_REASON_LABELS[a.pausedReason] : null,
          lastSeenAt: a?.lastSeenAt ?? null, lastActionAt: a?.lastActionAt ?? null, cloudActive: cl?.status === "active" && cl.hasSession,
          onThisDevice: !!a?.enabled && device !== null && a.deviceId === device,
        };
      }),
      automations: await automationsTx(ctx, tx, device),
    };
  });
}

/** Favoris plus vieux que ce délai : jamais contactés (premier passage, retour de vacances). */
export const FAVORITES_MAX_AGE_HOURS = 24;

/** Dernière lecture de la messagerie terminée : réussie ou non, et pourquoi. */
async function lastReadTx(tx: Tx, connectionId: string): Promise<{ status: string; code: string | null; http: number | null } | null> {
  return (await tx.maybeOne<{ status: string; code: string | null; http: number | null }>("select status, result->>'code' as code, (result->>'vintedStatus')::int as http from jobs where org_id = $1 and runs_in = 'browser' and payload->>'cloudKind' = 'sync_inbox' and payload->>'connectionId' = $2 and status <> 'running' order by created_at desc limit 1", [tx.orgId, connectionId])) ?? null;
}
/** Échec de lecture dit au vendeur, avec le code de Vinted (le support sait alors quoi regarder). */
function readFailure(last: { code: string | null; http: number | null } | null): string {
  if (last?.http === 0) return "Vinted n'a pas répondu à la lecture des messages.";
  if (last?.http) return `Vinted a refusé la lecture des messages (code ${last.http}).`;
  return last?.code === "selector_missing" ? "Les messages de Vinted n'ont pas été reconnus." : "La dernière lecture de Vinted a échoué.";
}
const readFailed = (last: { status: string } | null) => last !== null && last.status !== "succeeded";

/** Voyants de l'extension : ce qui parle aux acheteurs marche-t-il, ici et maintenant ? Sinon pourquoi, et quoi faire. */
async function automationsTx(ctx: OrgContext, tx: Tx, device: string | null): Promise<ExtensionAutomationStatus[]> {
  const settings = (await repos.orgs.byId(tx, ctx.orgId)).settings.automation;
  const auto = (await repos.extensionAutos.list(tx)).find((a) => a.enabled) ?? null;
  const rules = await repos.rules.list(tx);
  // D'abord ce qui bloque tout ; la première raison trouvée est la bonne.
  let block: Pick<ExtensionAutomationStatus, "reason" | "fix"> | null = null;
  if (!auto) block = { reason: "L'automatisation complète est coupée dans les options de l'extension.", fix: "browser" };
  else if (!device || auto.deviceId !== device) block = { reason: "L'automatisation est activée dans un autre navigateur.", fix: "browser" };
  else if ((await repos.automationState.get(tx)).globalPaused) block = { reason: "« Tout arrêter » est activé dans Selio.", fix: "setting" };
  else if (auto.pausedReason) block = { reason: `En pause : ${CLOUD_PAUSE_REASON_LABELS[auto.pausedReason]}. Regardez Vinted, puis synchronisez.`.slice(0, 200), fix: "sync" };
  else {
    const last = await lastReadTx(tx, auto.connectionId);
    const silentMin = auto.lastSeenAt ? (ctx.services.now().getTime() - new Date(auto.lastSeenAt).getTime()) / 60_000 : Infinity;
    if (last?.code === "not_logged_in") block = { reason: "Vinted est déconnecté dans ce navigateur : reconnectez-vous, puis synchronisez.", fix: "sync" };
    else if (last?.code === "wrong_account") block = { reason: "Un autre compte Vinted est connecté ici : changez de compte, puis synchronisez.", fix: "sync" };
    else if (readFailed(last)) block = { reason: readFailure(last), fix: "sync" };
    else if (silentMin > 35) block = { reason: "Pas synchronisé depuis un moment.", fix: "sync" };
  }
  const ruleOn = (kind: string) => rules.some((r) => r.kind === kind && r.enabled);
  const inScope = (scope: readonly string[]) => !auto || inAccountScope([...scope], auto.connectionId);
  const one = (key: ExtensionAutomationStatus["key"], enabled: boolean, scope: readonly string[]): ExtensionAutomationStatus => {
    if (!enabled) return { key, on: false, reason: "Coupé dans les réglages de Selio.", fix: "setting" };
    if (!inScope(scope)) return { key, on: false, reason: "Ce compte Vinted n'est pas choisi dans les réglages.", fix: "setting" };
    return block ? { key, on: false, ...block } : { key, on: true, reason: null, fix: null };
  };
  return [
    one("favorites", settings.favorites.enabled, settings.scopes.favorites),
    one("replies", settings.autoReply.enabled && (ruleOn("reply_on_new_message") || ruleOn("keyword_situation")), settings.scopes.replies),
    one("negotiation", settings.negotiation.enabled && ruleOn("auto_negotiate"), settings.scopes.negotiation),
  ];
}

/**
 * Interrupteur « Automatisation complète dans ce navigateur » : activable seulement avec l'accord courant
 * (texte d'accord de Selio Cloud, qui décrit ce mode). Un seul compte Vinted à la fois (le navigateur n'est
 * connecté qu'à un compte). Coupé : les envois automatiques encore en file redeviennent des tâches à valider.
 */
export async function setAuto(ctx: OrgContext, raw: unknown): Promise<ExtensionAutoState> {
  requireAction(ctx, "cloud.manage");
  const parsed = extensionAutoSetInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Réglage invalide", 400, parsed.error.flatten());
  const nowIso = ctx.services.now().toISOString();
  await withOrg(ctx, async (tx) => {
    const connection = (await eligibleConnections(tx)).find((c) => c.id === parsed.data.connectionId);
    if (!connection) throw new AppError("validation", "Compte Vinted introuvable, déconnecté ou Perso : il ne peut pas être automatisé.", 400);
    if (parsed.data.enabled) {
      if (!(await hasValidConsent(tx))) throw new AppError("consent_required", "Acceptez d'abord l'accord pour l'automatisation complète dans Selio (Selio Cloud › Accord) : il vaut pour l'extension, quel que soit votre forfait.", 409, { version: CLOUD_CONSENT_VERSION });
      if (!parsed.data.deviceId) throw new AppError("validation", "Mettez à jour l'extension Selio : l'automatisation complète s'active désormais pour un navigateur précis.", 400);
      if (!extensionHost(connection.config.vintedHost)) throw new AppError("validation", "Ce domaine Vinted n'est pas encore pris en charge par l'extension (vinted.fr, .be, .com).", 400);
      for (const other of await repos.extensionAutos.list(tx)) {
        if (other.connectionId !== connection.id && other.enabled) {
          await repos.extensionAutos.upsert(tx, other.connectionId, { enabled: false });
          await repos.jobs.browserAutoToApproval(tx, other.connectionId);
        }
      }
      await repos.extensionAutos.upsert(tx, connection.id, { enabled: true, enabledAt: nowIso, enabledBy: ctx.userId, deviceId: parsed.data.deviceId, lastSeenAt: nowIso });
      // Plein automatique : règles de réponse et de négociation actives, sans dernier clic (D64).
      await ensureFullAutoTx(ctx, tx, "extension");
    } else {
      await repos.extensionAutos.upsert(tx, connection.id, { enabled: false });
      await repos.jobs.browserAutoToApproval(tx, connection.id);
    }
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: parsed.data.enabled ? "extension.auto.enabled" : "extension.auto.disabled", targetType: "connection", targetId: connection.id, meta: { consentVersion: CLOUD_CONSENT_VERSION }, ip: ctx.ip });
  });
  return autoState(ctx, parsed.data.deviceId);
}

/** Reprise après une pause, en un clic (aucun acquittement exigé depuis le 1er décembre 2026). */
export async function resumeAuto(ctx: OrgContext, raw: unknown, deviceRaw?: unknown): Promise<ExtensionAutoState> {
  requireAction(ctx, "cloud.manage");
  const parsed = extensionAutoResumeInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Reprise invalide", 400, parsed.error.flatten());
  await withOrg(ctx, async (tx) => {
    const auto = await repos.extensionAutos.byConnection(tx, parsed.data.connectionId);
    if (!auto?.pausedReason) throw new AppError("conflict", "L'automatisation de ce compte n'est pas en pause.", 409);
    if (!(await hasValidConsent(tx))) throw new AppError("consent_required", "Acceptez d'abord les conditions de l'automatisation dans Selio.", 409, { version: CLOUD_CONSENT_VERSION });
    await repos.extensionAutos.upsert(tx, auto.connectionId, { pausedReason: null, pausedAt: null });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "extension.auto.resumed", targetType: "connection", targetId: auto.connectionId, meta: { previousReason: auto.pausedReason, acknowledged: isVintedPauseReason(auto.pausedReason) }, ip: ctx.ip });
  });
  return autoState(ctx, deviceRaw);
}

// ---------------------------------------------------------------- prochaine action (décidée par le serveur)

const wait = (reason: string, retryInMinutes: number): ExtensionAutoNext => ({ action: "wait", reason, retryInMinutes: Math.min(240, Math.max(0.5, Math.round(retryInMinutes * 10) / 10)) });

/** Passage interrompu (onglet fermé, navigateur quitté pendant une action) : jamais renvoyé, AUCUNE pause (le vendeur n'a rien à faire). */
async function recoverStaleTx(tx: Tx, auto: ExtensionAuto, now: Date): Promise<void> {
  const before = now.getTime() - CLOUD_LOCK_STALE_MINUTES * 60_000;
  for (const job of await repos.jobs.runningBrowserAuto(tx, auto.connectionId)) {
    if (new Date(job.startedAt ?? job.updatedAt).getTime() >= before) continue;
    const nowIso = now.toISOString();
    const sync = job.payload.cloudKind === "sync_inbox";
    await repos.jobs.update(tx, job.id, { status: "failed", error: sync ? "Lecture interrompue (navigateur fermé ?)." : `Envoi interrompu (navigateur fermé ?). ${UNCERTAIN}`, finishedAt: nowIso });
    const action = await repos.cloudActions.byJob(tx, job.id);
    if (action?.status === "running") await repos.cloudActions.update(tx, action.id, { status: "failed", finishedAt: nowIso, detail: { ...action.detail, code: "error", sideEffects: sync ? "none" : "unknown", message: "passage interrompu" } });
    const messageId = typeof job.result?.messageId === "string" ? job.result.messageId : null;
    if (messageId) await repos.messages.update(tx, messageId, { status: "failed", error: UNCERTAIN }).catch(() => null);
    await repos.audit.add(tx, { actorUserId: null, action: "extension.auto.interrupted", targetType: "connection", targetId: auto.connectionId, meta: { jobId: job.id, sync } });
  }
}

/**
 * Ce que l'extension doit faire maintenant pour le compte activé : attendre (avec la raison et le délai),
 * lire la messagerie, ou envoyer un message préparé. Chaque appel compte comme un signe de vie de l'extension
 * (routage des tâches vers le navigateur). La tâche rendue est prise sous verrou (jamais deux fois).
 * Seul le navigateur qui a activé l'interrupteur reçoit une action : un autre (autre poste, autre compte
 * Vinted connecté) attend, sans compter comme un signe de vie.
 */
export async function nextAction(ctx: OrgContext, deviceRaw?: unknown, capsRaw?: unknown): Promise<ExtensionAutoNext> {
  const device = deviceOf(deviceRaw);
  // Ce que sait faire cette version de l'extension : une ancienne ne reçoit jamais une action qu'elle ne connaît pas.
  const canFavorites = typeof capsRaw === "string" && capsRaw.split(",").includes("favorites");
  // Bouton « Synchroniser » de l'extension.
  const asked = typeof capsRaw === "string" && capsRaw.split(",").includes("sync");
  const { services } = ctx;
  const now = services.now();
  const nowIso = now.toISOString();
  const machine = await machinePausedUntil(services, now);
  return withOrg(ctx, async (tx) => {
    const auto = (await repos.extensionAutos.list(tx)).find((a) => a.enabled);
    if (!auto) return wait("disabled", 30);
    if (!device || auto.deviceId !== device) return wait("other_device", 30);
    const connection = (await eligibleConnections(tx)).find((c) => c.id === auto.connectionId);
    if (!connection) return wait("connection_unavailable", 30);
    await repos.extensionAutos.upsert(tx, auto.connectionId, { lastSeenAt: nowIso });
    await recoverStaleTx(tx, auto, now);
    const fresh = (await repos.extensionAutos.lockedByConnection(tx, auto.connectionId))!;
    if ((await repos.automationState.get(tx)).globalPaused) return wait("global_pause", 15);
    if (!(await hasValidConsent(tx))) return wait("no_consent", 30);
    if (fresh.pausedReason) {
      const resumeAfter = autoResumeMinutes(services);
      const since = fresh.pausedAt ? (now.getTime() - new Date(fresh.pausedAt).getTime()) / 60_000 : Number.POSITIVE_INFINITY;
      // Reprise automatique après un signal de Vinted (ou une interruption) : seule la pause du client attend un clic.
      if (fresh.pausedReason === "client" || resumeAfter === 0 || since < resumeAfter) return wait("paused", fresh.pausedReason === "client" || resumeAfter === 0 ? 30 : Math.max(0.5, resumeAfter - since));
      await repos.extensionAutos.upsert(tx, auto.connectionId, { pausedReason: null, pausedAt: null });
      await repos.audit.add(tx, { actorUserId: null, action: "extension.auto.resumed", targetType: "connection", targetId: auto.connectionId, meta: { previousReason: fresh.pausedReason, automatic: true, afterMinutes: Math.round(since) } });
    }
    if (machine) return wait("machine_paused", Math.max(1, (new Date(machine.until).getTime() - now.getTime()) / 60_000));
    // Compte actif dans Selio Cloud : le Cloud s'en charge (jamais deux automatisations sur le même compte).
    const cloud = await repos.cloudAccounts.byConnection(tx, auto.connectionId);
    if (cloud?.status === "active" && cloud.hasSession) return wait("cloud_active", 30);
    const fast = fullSpeed(services);
    const org = await repos.orgs.byId(tx, ctx.orgId);
    if (!fast && !isWithinSchedule(cloudActiveHours(org.settings.timezone, services.config?.cloudActiveHours), now)) return wait("outside_active_hours", 30);
    if ((await repos.jobs.runningBrowserAuto(tx, auto.connectionId)).length > 0) return wait("busy", 2);
    if (!fast && (await repos.cloudActions.countBrowserSince(tx, new Date(now.getTime() - 3_600_000).toISOString(), auto.connectionId)) >= CLOUD_MAX_ACTIONS_PER_HOUR) return wait("hourly_limit", 10);
    // « Synchroniser » après une lecture ratée (Vinted déconnecté, autre compte) : relue tout de suite, avant tout envoi.
    // Dans tous les autres cas, le rythme et les plafonds restent les mêmes.
    const reread = asked && readFailed(await lastReadTx(tx, auto.connectionId));
    if (!fast && !reread && fresh.nextActionAt && new Date(fresh.nextActionAt).getTime() > now.getTime()) return wait("too_soon", (new Date(fresh.nextActionAt).getTime() - now.getTime()) / 60_000);
    const host = extensionHost(connection.config.vintedHost);
    if (!host) return wait("host_unsupported", 60);

    // 1. Envois dus (réponses, négociation) avant toute lecture.
    const quotas = (await repos.subscriptions.get(tx))?.quotas ?? PLAN_QUOTAS.free;
    const dayStart = cloudDayStart(now);
    // Plafond du jour de l'offre : envois du Cloud et de l'extension confondus (lectures non comprises).
    const sentToday = await repos.cloudActions.countSince(tx, dayStart, undefined, { excludeKinds: NOT_IN_DAILY_QUOTA });
    const dailyLimited = !fast && sentToday >= quotas.automationActionsPerDay;
    if (!dailyLimited && !reread) {
      const dueJobs = await repos.jobs.dueBrowserAuto(tx, auto.connectionId, nowIso);
      const remaining = Math.max(0, dueJobs.length - 1);
      for (const job of dueJobs) {
        // Changement de prix d'une annonce (dressing intelligent) : fait par l'extension sur la page de modification.
        // Publication (ou republication) d'une annonce : page « Vendre » ouverte par l'extension.
        if (job.payload.cloudKind === "publish_listing") {
          const pub = await preparePublishTx(tx, job, auto.connectionId, host, now);
          if (pub === "skip") continue;
          const sourceRef = typeof job.payload.republishOf === "string" && /^\d{1,20}$/.test(job.payload.republishOf) ? job.payload.republishOf : null;
          return { action: "publish", remaining, jobId: job.id, sellUrl: `https://${host}/items/new`, listing: sourceRef ? { ...pub, sourceRef } : pub, member: expectedMemberOf(connection), retryInMinutes: fast ? FULL_SPEED_RETRY_MINUTES : 3 };
        }
        if (job.payload.cloudKind === "first_message") {
          if (!canFavorites) continue;
          const first = await prepareFirstMessageTx(tx, job, org.settings.automation.favorites.enabled, now);
          if (first === "skip") continue;
          return { action: "first_message", remaining, jobId: job.id, inboxUrl: `https://${host}/inbox`, ...first, member: expectedMemberOf(connection), retryInMinutes: fast ? FULL_SPEED_RETRY_MINUTES : 3 };
        }
        // Suppression de l'ancienne annonce (seconde moitié d'une republication).
        if (job.payload.cloudKind === "delete_listing") {
          const ref = typeof job.payload.externalRef === "string" && /^\d{1,20}$/.test(job.payload.externalRef) ? job.payload.externalRef : null;
          if (!ref || !(await repos.jobs.claimBrowserAuto(tx, job.id, nowIso))) continue;
          const action = await repos.cloudActions.add(tx, { accountId: null, source: "browser", connectionId: auto.connectionId, kind: "hide_listing", level: "heavy", status: "running", jobId: job.id, detail: { ruleName: "Republication : ancienne annonce" }, startedAt: nowIso, createdAt: nowIso });
          await repos.jobs.update(tx, job.id, { result: { ...(job.result ?? {}), extAuto: true, cloudActionId: action.id } });
          return { action: "delete_listing", remaining, jobId: job.id, itemUrl: `https://${host}/items/${ref}`, member: expectedMemberOf(connection), retryInMinutes: fast ? FULL_SPEED_RETRY_MINUTES : 3 };
        }
        if (job.payload.cloudKind === "edit_price") {
          // Changements de prix sur Vinted : ouverts (D97). Si la constante est refermée (comme D87), une tâche déjà en
          // file est annulée, jamais exécutée, sauf la modification de test du « Scénario complet » de Selio Admin (D96),
          // créée par le serveur seulement (jamais par une requête du client), sur un compte de l'équipe, avec l'accord coché.
          if (!VINTED_PRICE_CHANGES_OPEN && job.payload.realTestEdit !== true) {
            await repos.jobs.update(tx, job.id, { status: "cancelled", finishedAt: nowIso, error: VINTED_PRICE_CHANGES_CLOSED_TEXT.slice(0, 500) });
            continue;
          }
          const edit = await prepareEditPriceTx(tx, job, auto.connectionId, host, now);
          if (edit === "skip") continue;
          return { action: "edit_price", remaining, jobId: job.id, editUrl: edit.url, priceCents: edit.priceCents, member: expectedMemberOf(connection), retryInMinutes: fast ? FULL_SPEED_RETRY_MINUTES : 3 };
        }
        const prepared = await prepareSendTx(ctx, tx, job, auto.connectionId, host, now, fast);
        if (prepared === "skip") continue;
        return { action: "send", remaining, jobId: job.id, conversationUrl: prepared.url, text: prepared.text, ...(prepared.offer ? { offer: prepared.offer } : {}), member: expectedMemberOf(connection), retryInMinutes: fast ? FULL_SPEED_RETRY_MINUTES : 3 };
      }
    }
    if (dailyLimited && !reread) return wait("daily_limit", 60);

    // 2. Lecture de la messagerie si la précédente est assez ancienne.
    const baseInterval = cloudSettings(services).inboxSyncMinutes;
    if (baseInterval === 0) return wait("sync_disabled", 30);
    // Au rythme du compte : intervalle doublé après un avertissement de Vinted (D66).
    // À fond : une lecture par minute au plus (sinon au rythme du compte, doublé après un avertissement, D66).
    const interval = fast ? 1 : pacedDelay(baseInterval, await pacingForConnectionTx(tx, auto.connectionId, now));
    const last = await repos.jobs.lastBrowserSyncAt(tx, auto.connectionId);
    const dueIn = last ? interval - (now.getTime() - new Date(last).getTime()) / 60_000 : 0;
    if (dueIn > 0 && !reread) return wait("idle", fast ? Math.max(FULL_SPEED_RETRY_MINUTES, dueIn) : Math.min(dueIn, 5));
    const job = await repos.jobs.create(tx, {
      kind: "connector.sync", status: "running", dedupeKey: `ext.sync_inbox:${auto.connectionId}:${nowIso}`, ruleId: null, runsIn: "browser", maxAttempts: 1,
      payload: { extAuto: true, connectionId: auto.connectionId, cloudKind: "sync_inbox" }, scheduledFor: nowIso, startedAt: nowIso, createdAt: nowIso,
    });
    const action = await repos.cloudActions.add(tx, { accountId: null, source: "browser", connectionId: auto.connectionId, kind: "sync_inbox", level: "light", status: "running", jobId: job.id, startedAt: nowIso, createdAt: nowIso });
    await repos.jobs.update(tx, job.id, { result: { extAuto: true, cloudActionId: action.id } });
    return { action: "sync_inbox", jobId: job.id, inboxUrl: `https://${host}/inbox`, maxConversations: cloudSettings(services).inboxMaxConversations, ...(canFavorites && org.settings.automation.favorites.enabled ? { readFavorites: true } : {}), member: expectedMemberOf(connection), retryInMinutes: fast ? FULL_SPEED_RETRY_MINUTES : 3 };
  });
}

/** Revérifie et prend une publication : « skip » si l'article est vendu, archivé, sans photo ou sans prix. */
async function preparePublishTx(tx: Tx, job: Job, connectionId: string, host: string, now: Date): Promise<"skip" | ExtensionPublishListing> {
  const nowIso = now.toISOString();
  const itemId = typeof job.payload.itemId === "string" ? job.payload.itemId : null;
  const item = itemId ? await repos.items.byId(tx, itemId).catch(() => null) : null;
  const reason = !item ? "item_unknown" : item.status === "sold" || item.status === "archived" ? "item_not_for_sale" : item.photos.length === 0 ? "no_photo" : !item.listedPriceCents || item.listedPriceCents < 100 ? "no_price" : null;
  if (!item || reason) {
    await repos.jobs.update(tx, job.id, { status: "skipped", result: { ...(job.result ?? {}), extAuto: true, reason: reason ?? "item_unknown" }, finishedAt: nowIso });
    return "skip";
  }
  if (!(await repos.jobs.claimBrowserAuto(tx, job.id, nowIso))) return "skip";
  const action = await repos.cloudActions.add(tx, { accountId: null, source: "browser", connectionId, kind: "republish", level: "heavy", status: "running", jobId: job.id, detail: { itemId: item.id, ruleName: job.payload.republishOf ? "Republication" : "Publication" }, startedAt: nowIso, createdAt: nowIso });
  await repos.jobs.update(tx, job.id, { result: { ...(job.result ?? {}), extAuto: true, cloudActionId: action.id } });
  const attrs = (item.attributes ?? {}) as { colors?: unknown };
  void host;
  return {
    itemId: item.id,
    // Republication de la gestion de stock : titre et prix de la republication (prix décidé par l'IA, jamais sous le plancher).
    title: (typeof job.payload.title === "string" && job.payload.title.trim() ? job.payload.title : item.title).slice(0, 200),
    description: (item.description ?? "").slice(0, 5000),
    priceCents: typeof job.payload.priceCents === "number" && job.payload.priceCents >= 100 ? Math.max(job.payload.priceCents, item.floorPriceCents ?? 0) : item.listedPriceCents!,
    brand: item.brand ?? null,
    size: item.size ?? null,
    condition: item.condition ? ITEM_CONDITION_LABELS[item.condition] : null,
    category: item.category ? ITEM_CATEGORY_LABELS[item.category] : null,
    colors: Array.isArray(attrs.colors) ? attrs.colors.filter((c): c is string => typeof c === "string").slice(0, 3) : [],
    photoUrls: [...item.photos].sort((a, b) => a.position - b.position).slice(0, 20).map((p) => p.url),
  };
}

/** Revérifie et prend un changement de prix : « skip » si l'annonce n'est plus en vente ou si le prix est illisible. */
async function prepareEditPriceTx(tx: Tx, job: Job, connectionId: string, host: string, now: Date): Promise<"skip" | { url: string; priceCents: number }> {
  const nowIso = now.toISOString();
  const ref = typeof job.payload.externalRef === "string" && /^\d{1,20}$/.test(job.payload.externalRef) ? job.payload.externalRef : null;
  const price = typeof job.payload.targetPriceCents === "number" && Number.isInteger(job.payload.targetPriceCents) && job.payload.targetPriceCents >= 100 ? job.payload.targetPriceCents : null;
  const itemId = typeof job.payload.itemId === "string" ? job.payload.itemId : null;
  const item = itemId ? await repos.items.byId(tx, itemId).catch(() => null) : null;
  if (!ref || !price || !item || item.status === "sold" || item.status === "archived") {
    await repos.jobs.update(tx, job.id, { status: "skipped", result: { ...(job.result ?? {}), extAuto: true, reason: !item || item.status === "sold" || item.status === "archived" ? "item_not_listed" : "price_unknown" }, finishedAt: nowIso });
    return "skip";
  }
  const claimed = await repos.jobs.claimBrowserAuto(tx, job.id, nowIso);
  if (!claimed) return "skip";
  const action = await repos.cloudActions.add(tx, { accountId: null, source: "browser", connectionId, kind: "bulk_edit", level: "heavy", status: "running", jobId: job.id, detail: { itemId: item.id, ...(typeof job.payload.ruleName === "string" ? { ruleName: job.payload.ruleName.slice(0, 120) } : {}) }, startedAt: nowIso, createdAt: nowIso });
  await repos.jobs.update(tx, job.id, { result: { ...(job.result ?? {}), extAuto: true, cloudActionId: action.id } });
  return { url: `https://${host}/items/${ref}/edit`, priceCents: price };
}

/** Revérifie et prend un envoi : « skip » s'il doit attendre ou a été écarté (journalisé). */
async function prepareSendTx(ctx: OrgContext, tx: Tx, job: Job, connectionId: string, host: string, now: Date, fast = false): Promise<"skip" | { url: string; text: string; offer: ExtensionSendOffer | null }> {
  const nowIso = now.toISOString();
  const skipJob = async (reason: string) => {
    await repos.jobs.update(tx, job.id, { status: "skipped", result: { ...(job.result ?? {}), extAuto: true, reason }, finishedAt: nowIso });
    await repos.cloudActions.add(tx, { accountId: null, source: "browser", connectionId, kind: "reply", level: "light", status: "skipped", jobId: job.id, detail: { reason: reason.slice(0, 60) }, createdAt: nowIso });
    const draftId = typeof job.payload.draftMessageId === "string" ? job.payload.draftMessageId : null;
    const draft = draftId ? await repos.messages.byId(tx, draftId).catch(() => null) : null;
    if (draft && (draft.status === "draft" || draft.status === "failed")) await repos.messages.delete(tx, draft.id);
    return "skip" as const;
  };
  if (now.getTime() - new Date(job.createdAt).getTime() > CLOUD_JOB_MAX_AGE_HOURS * 3_600_000) return skipJob("expired");
  const convId = typeof job.payload.conversationId === "string" ? job.payload.conversationId : null;
  const conv = convId ? await repos.conversations.byId(tx, convId).catch(() => null) : null;
  if (!conv || !conv.externalRef || !VINTED_CONVERSATION_REF.test(conv.externalRef)) return skipJob("conversation_unknown");
  if (conv.connectionId !== connectionId) return skipJob("account_mismatch");
  if (conv.status === "archived") return skipJob("conversation_archived");
  if (conv.botPaused) return skipJob("bot_paused");
  const msgs = await repos.messages.forConversation(tx, conv.id);
  const draftId = typeof job.payload.draftMessageId === "string" ? job.payload.draftMessageId : null;
  const prepared = draftId ? msgs.find((m) => m.id === draftId && (m.status === "draft" || m.status === "failed")) ?? null : null;
  if (draftId && !prepared) return skipJob("follow_up_obsolete");
  const delivered = deliveredMessages(msgs.filter((m) => m.id !== prepared?.id));
  if (delivered[delivered.length - 1]?.direction === "outbound") return skipJob("already_answered");
  const org = await repos.orgs.byId(tx, ctx.orgId);
  const limits = (await effectiveLimitsTx(tx, org, { connectionId, now })).limits;
  if (!fast && !checkMessageDelay(limitsContextFor(msgs, limits, now)).allowed) return "skip";
  const rule = job.ruleId ? await repos.rules.byId(tx, job.ruleId).catch(() => null) : null;
  const hasBody = typeof job.payload.body === "string" && job.payload.body.trim().length > 0;
  const templateRule = rule?.kind === "reply_on_new_message";
  if (!prepared && !hasBody && (job.payload.handoff === true || !templateRule)) return skipJob("nothing_to_send");
  const customer = await repos.customers.byId(tx, conv.customerId).catch(() => null);
  const item = conv.itemId ? await repos.items.byId(tx, conv.itemId).catch(() => null) : null;
  const text = (prepared ? prepared.body : hasBody ? (job.payload.body as string) : renderTemplate(rule?.config.template ?? "Bonjour {{prenom}}, merci pour votre message.", { prenom: customer?.displayName.split(" ")[0] ?? "", article: item?.title ?? "l'article" })).slice(0, 2000);
  if (!text.trim()) return skipJob("empty_message");
  const claimed = await repos.jobs.claimBrowserAuto(tx, job.id, nowIso);
  if (!claimed) return "skip";
  const message = prepared
    ? await repos.messages.update(tx, prepared.id, { status: "pending", body: text, error: null })
    : await repos.messages.create(tx, { conversationId: conv.id, direction: "outbound", source: "automation", status: "pending", body: text, offerCents: typeof job.payload.offerCents === "number" ? job.payload.offerCents : null, ruleId: rule?.id ?? null });
  const detail: CloudActionDetail = { conversationRef: conv.externalRef, conversationId: conv.id, messageLength: text.length, ...(typeof job.payload.ruleName === "string" ? { ruleName: job.payload.ruleName.slice(0, 120) } : {}) };
  const action = await repos.cloudActions.add(tx, { accountId: null, source: "browser", connectionId, kind: "reply", level: "light", status: "running", jobId: job.id, detail, startedAt: nowIso, createdAt: nowIso });
  await repos.jobs.update(tx, job.id, { result: { extAuto: true, cloudActionId: action.id, messageId: message.id, fromDraft: prepared !== null } });
  const offer = org.settings.automation.negotiation.timing.sendOffers ? vintedOfferFor(job.payload, text, customer?.displayName.split(" ")[0] ?? "") : null;
  if (offer) await repos.jobs.update(tx, job.id, { result: { extAuto: true, cloudActionId: action.id, messageId: message.id, fromDraft: prepared !== null, offerText: offer.text } });
  return { url: `https://${host}/inbox/${conv.externalRef}`, text, offer };
}

/** Premier message aux favoris : écarté s'il est trop vieux, si le réglage a été coupé, ou si une conversation s'est ouverte entre-temps. */
async function prepareFirstMessageTx(tx: Tx, job: Job, enabled: boolean, now: Date): Promise<"skip" | { receiverId: string; itemRef: string; text: string }> {
  const nowIso = now.toISOString();
  const p = job.payload;
  const digits = (v: unknown) => (typeof v === "string" && /^\d{1,20}$/.test(v) ? v : null);
  const receiverId = digits(p.receiverId), itemRef = digits(p.itemExternalRef), text = typeof p.body === "string" ? p.body.trim().slice(0, 2000) : "";
  const customer = typeof p.buyerHandle === "string" ? await repos.customers.byHandle(tx, "vinted", p.buyerHandle) : null;
  const opened = customer && typeof p.connectionId === "string" ? await repos.conversations.latestVintedFor(tx, customer.id, p.connectionId) : null;
  const reason = !receiverId || !itemRef || !text ? "invalid" : !enabled ? "favorites_off" : now.getTime() - new Date(job.createdAt).getTime() > CLOUD_JOB_MAX_AGE_HOURS * 3_600_000 ? "expired" : opened ? "conversation_opened" : null;
  if (reason) {
    await repos.jobs.update(tx, job.id, { status: "skipped", result: { ...(job.result ?? {}), extAuto: true, reason }, finishedAt: nowIso });
    return "skip";
  }
  if (!(await repos.jobs.claimBrowserAuto(tx, job.id, nowIso))) return "skip";
  const action = await repos.cloudActions.add(tx, { accountId: null, source: "browser", connectionId: p.connectionId as string, kind: "reply", level: "light", status: "running", jobId: job.id, detail: { messageLength: text.length, ruleName: "Messages aux favoris" }, startedAt: nowIso, createdAt: nowIso });
  await repos.jobs.update(tx, job.id, { result: { extAuto: true, cloudActionId: action.id } });
  return { receiverId: receiverId!, itemRef: itemRef!, text };
}

/**
 * Offre Vinted d'une réponse de négociation : seulement pour une décision de la politique (accepter, contre-offre) sur un
 * article seul (un lot porte sur plusieurs articles), et si le vendeur n'a pas retouché le message (le prix a pu changer).
 */
export function vintedOfferFor(payload: Record<string, unknown>, text: string, firstName: string): ExtensionSendOffer | null {
  const cents = payload.offerCents;
  if (payload.bundle || typeof cents !== "number" || !Number.isInteger(cents) || cents < 100 || payload.body !== text) return null;
  const hello = `Bonjour${firstName ? ` ${firstName}` : ""}, `;
  const price = `${(cents / 100).toFixed(2).replace(".", ",")} €`;
  if (payload.decision === "accept") return { kind: "accept", cents, text: `${hello}c'est d'accord pour ${price} ! J'ai accepté votre offre, vous pouvez acheter l'article.` };
  if (payload.decision === "counter") return { kind: "counter", cents, text: `${hello}merci pour votre proposition. Je vous envoie une offre à ${price} : si elle vous convient, vous pouvez acheter directement à ce prix.` };
  return null;
}

// ---------------------------------------------------------------- compte rendu de l'extension

export interface ReportResult {
  status: "recorded";
  code: CloudRunCode;
  paused: boolean;
  inbox: InboxProcessResult | null;
}

/**
 * Compte rendu d'une action rendue par `nextAction`. La pause d'un signal de Vinted est écrite d'abord
 * (transaction courte), puis le reste ; les propriétaires reçoivent l'email ; rien n'est retenté.
 */
export async function reportAction(ctx: OrgContext, raw: unknown, opts: { rng?: () => number } = {}): Promise<ReportResult> {
  const parsed = extensionAutoReport.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Compte rendu invalide", 400, parsed.error.flatten());
  const r = parsed.data;
  const { services } = ctx;
  const rng = opts.rng ?? Math.random;
  const now = services.now();
  const nowIso = now.toISOString();
  let published: { title: string; itemId: string } | null = null;
  const code = r.code;
  const pause = PAUSE_CODES.includes(code);
  const ref = await withOrg(ctx, async (tx) => {
    const job = await repos.jobs.byId(tx, r.jobId).catch(() => null);
    if (!job || job.payload.extAuto !== true || job.status !== "running" || typeof job.payload.connectionId !== "string") throw new AppError("conflict", "Cette action n'est plus attendue.", 409);
    const connection = await repos.connections.byId(tx, job.payload.connectionId).catch(() => null);
    return { job, connectionId: job.payload.connectionId, label: connection?.label ?? "Compte Vinted" };
  });
  if (pause) {
    await withOrg(ctx, async (tx) => {
      await repos.extensionAutos.pauseForSignal(tx, ref.connectionId, code as "captcha", nowIso);
      await repos.audit.add(tx, { actorUserId: null, action: "extension.auto.paused", targetType: "connection", targetId: ref.connectionId, meta: { reason: code, automatic: true, jobId: ref.job.id } });
    });
    await notifyPaused(services, ctx.orgId, ref.label, code, "browser");
  }
  const sync = ref.job.payload.cloudKind === "sync_inbox";
  const launched = code !== "unavailable";
  const nothingSent = r.sideEffects === "none";
  await withOrg(ctx, async (tx) => {
    const action = await repos.cloudActions.byJob(tx, ref.job.id);
    const detail: CloudActionDetail = { ...(action?.detail ?? {}), code, ...(typeof r.durationMs === "number" ? { durationMs: r.durationMs } : {}), ...(!sync && code !== "ok" ? { sideEffects: r.sideEffects } : {}) };
    const messageId = typeof ref.job.result?.messageId === "string" ? ref.job.result.messageId : null;
    const fromDraft = ref.job.result?.fromDraft === true;
    const settleMessage = async (error: string) => {
      if (!messageId) return;
      if (nothingSent && fromDraft) await repos.messages.update(tx, messageId, { status: "draft", error: null });
      else if (nothingSent) await repos.messages.delete(tx, messageId);
      else await repos.messages.update(tx, messageId, { status: "failed", error: `${error} ${UNCERTAIN}`.slice(0, 500) });
    };
    // Délai humain au rythme du compte : doublé après un avertissement de Vinted (D66).
    const pacing = await pacingForConnectionTx(tx, ref.connectionId, now);
    const pace = { lastActionAt: nowIso, nextActionAt: fullSpeed(services) ? nowIso : new Date(now.getTime() + pacedDelay(CLOUD_MIN_MINUTES_BETWEEN_ACTIONS + rng() * CLOUD_JITTER_MAX_MINUTES, pacing) * 60_000).toISOString() };
    if (!launched) {
      // Aucun onglet n'a pu s'ouvrir : rien n'a touché Vinted.
      await settleMessage(CLOUD_RUN_CODE_LABELS[code]);
      if (sync) await repos.jobs.update(tx, ref.job.id, { status: "skipped", result: { extAuto: true, code }, finishedAt: nowIso });
      else await repos.jobs.update(tx, ref.job.id, { status: "queued", startedAt: null, result: { extAuto: true, code: "requeued" } });
      if (action) await repos.cloudActions.remove(tx, action.id);
      return;
    }
    if (code === "ok") {
      // Prix changé sur Vinted : le prix affiché de l'article Selio suit.
      if (ref.job.payload.cloudKind === "edit_price" && typeof ref.job.payload.itemId === "string" && typeof ref.job.payload.targetPriceCents === "number") {
        await repos.items.update(tx, ref.job.payload.itemId, { listedPriceCents: ref.job.payload.targetPriceCents }).catch(() => null);
        await repos.audit.add(tx, { actorUserId: null, action: "listing_action.done", targetType: "inventory_item", targetId: ref.job.payload.itemId, meta: { action: ref.job.payload.listingAction ?? "price", priceCents: ref.job.payload.targetPriceCents, browser: true } });
      }
      // Annonce publiée sur Vinted : l'article Selio porte sa référence et passe « en vente ». Republication : l'ancienne
      // annonce est supprimée ensuite (tâche suivante de l'extension).
      if (ref.job.payload.cloudKind === "publish_listing" && typeof ref.job.payload.itemId === "string") {
        const connection = await repos.connections.byId(tx, ref.connectionId).catch(() => null);
        const host = extensionHost(connection?.config.vintedHost) ?? "www.vinted.fr";
        const item = await repos.items.byId(tx, ref.job.payload.itemId).catch(() => null);
        if (item && r.publishedRef) {
          await repos.items.update(tx, item.id, { externalRef: r.publishedRef, externalUrl: `https://${host}/items/${r.publishedRef}`, status: "listed", connectionId: ref.connectionId, listedAt: nowIso }).catch(() => null);
        }
        const oldRef = typeof ref.job.payload.republishOf === "string" ? ref.job.payload.republishOf : null;
        if (oldRef && oldRef !== r.publishedRef) {
          await repos.jobs.create(tx, {
            kind: "automation.evaluate", status: "queued", ruleId: null, runsIn: "browser", maxAttempts: 1,
            dedupeKey: `ext.delete:${oldRef}`,
            payload: { extAuto: true, connectionId: ref.connectionId, cloudKind: "delete_listing", heavy: true, itemId: ref.job.payload.itemId, externalRef: oldRef, ruleName: "Republication : suppression de l'ancienne annonce" },
            result: { awaitingBrowser: true },
            scheduledFor: nowIso, createdAt: nowIso,
          });
        }
        if (item && r.publishedRef && !oldRef) published = { title: item.title, itemId: item.id };
        await repos.audit.add(tx, { actorUserId: null, action: oldRef ? "listing_action.republished" : "listing_action.published", targetType: "inventory_item", targetId: ref.job.payload.itemId, meta: { browser: true, ref: r.publishedRef ?? null, oldRef } });
      }
      if (messageId) {
        // Offre passée sur Vinted : le texte envoyé est celui qui l'accompagne, Selio garde le même.
        const offerText = r.offerDone === true && typeof ref.job.result?.offerText === "string" ? ref.job.result.offerText : null;
        const sent = await repos.messages.update(tx, messageId, { status: "sent", sentAt: nowIso, error: null, ...(offerText ? { body: offerText } : {}) });
        const conv = await repos.conversations.byId(tx, sent.conversationId);
        await repos.conversations.update(tx, conv.id, { lastMessageAt: nowIso, lastMessagePreview: sent.body.slice(0, 120), negotiationRounds: sent.offerCents !== null ? conv.negotiationRounds + 1 : conv.negotiationRounds });
        await repos.customers.update(tx, conv.customerId, { lastContactAt: nowIso }).catch(() => null);
        await repos.usage.record(tx, "automation.action", { jobId: ref.job.id, browser: true });
      }
      await repos.jobs.update(tx, ref.job.id, { status: "succeeded", error: null, result: { ...(ref.job.result ?? {}), code }, finishedAt: nowIso });
      if (action) await repos.cloudActions.update(tx, action.id, { status: "done", finishedAt: nowIso, detail });
    } else if (pause) {
      await settleMessage(CLOUD_RUN_CODE_LABELS[code]);
      await repos.jobs.update(tx, ref.job.id, sync || !nothingSent
        ? { status: "failed", error: sync ? CLOUD_RUN_CODE_LABELS[code] : `${CLOUD_RUN_CODE_LABELS[code]}. ${UNCERTAIN}`, result: { ...(ref.job.result ?? {}), code }, finishedAt: nowIso }
        : { status: "queued", startedAt: null, error: CLOUD_RUN_CODE_LABELS[code], result: { ...(ref.job.result ?? {}), code } });
      if (action) await repos.cloudActions.update(tx, action.id, { status: "paused", finishedAt: nowIso, detail });
    } else {
      // Erreur, page non reconnue, délai, session Vinted absente du navigateur : jamais renvoyé si un clic a pu avoir lieu.
      // Mauvais compte Vinted connecté dans ce navigateur : rien lu ni envoyé, action écartée, AUCUNE pause.
      const wrongAccount = code === "wrong_account";
      await settleMessage(CLOUD_RUN_CODE_LABELS[code]);
      const requeue = !sync && nothingSent && (code === "not_logged_in" || wrongAccount);
      await repos.jobs.update(tx, ref.job.id, requeue
        ? { status: "queued", startedAt: null, error: CLOUD_RUN_CODE_LABELS[code], result: { ...(ref.job.result ?? {}), code } }
        : sync && wrongAccount
          ? { status: "skipped", error: CLOUD_RUN_CODE_LABELS[code], result: { ...(ref.job.result ?? {}), code }, finishedAt: nowIso }
          : { status: "failed", error: nothingSent ? CLOUD_RUN_CODE_LABELS[code] : `${CLOUD_RUN_CODE_LABELS[code]}. ${UNCERTAIN}`, result: { ...(ref.job.result ?? {}), code, ...(sync && r.vintedStatus !== undefined ? { vintedStatus: r.vintedStatus } : {}) }, finishedAt: nowIso });
      if (action) await repos.cloudActions.update(tx, action.id, { status: wrongAccount ? "skipped" : "failed", finishedAt: nowIso, detail });
      // Navigateur déconnecté de Vinted, ou connecté à un autre compte : on attend 30 min avant de redemander.
      if (code === "not_logged_in" || wrongAccount) pace.nextActionAt = new Date(now.getTime() + 30 * 60_000).toISOString();
    }
    await repos.extensionAutos.upsert(tx, ref.connectionId, pace);
  });
  // Compte jamais relevé : le membre Vinted vu par l'extension devient celui du compte (vérifié ensuite à chaque action).
  if (code === "ok" && r.seenMember && (r.seenMember.memberId || r.seenMember.handle)) {
    await withOrg(ctx, async (tx) => {
      const connection = (await repos.connections.list(tx)).find((c) => c.id === ref.connectionId);
      const cfg = (connection?.config ?? {}) as Record<string, unknown>;
      if (!connection || typeof cfg.vintedMemberId === "string" || typeof cfg.displayHandle === "string") return;
      await repos.connections.update(tx, connection.id, { config: { ...cfg, ...(r.seenMember!.memberId ? { vintedMemberId: r.seenMember!.memberId } : {}), ...(r.seenMember!.handle ? { displayHandle: r.seenMember!.handle } : {}) } });
      await repos.audit.add(tx, { actorUserId: null, action: "extension.auto.member_bound", targetType: "connection", targetId: connection.id, meta: { memberId: r.seenMember!.memberId } });
    });
  }
  // Première publication sur Vinted : l'équipe est prévenue (réglage « Annonce publiée » ; pas les republications).
  const pub = published as { title: string; itemId: string } | null;
  if (pub) {
    const org = await services.db.withGlobal((tx) => repos.orgs.byId(tx, ctx.orgId));
    if (org.settings.notifications.listingPublished) await notifyTeam(services, ctx.orgId, { title: `En ligne sur Vinted : « ${pub.title.slice(0, 80)} »`, body: "L'extension a publié l'annonce. Elle est maintenant en vente.", url: `/app/items/${pub.itemId}`, action: "items.read", email: false });
  }
  let inbox: InboxProcessResult | null = null;
  if (sync && code === "ok") inbox = await processInboxSnapshot(services, ctx.orgId, { source: "browser", connectionId: ref.connectionId, jobId: ref.job.id }, r.inbox ?? { conversations: [], listSource: "none" });
  if (sync && code === "ok" && r.favorites?.length) await queueFavorites(ctx, ref.connectionId, r.favorites, now);
  return { status: "recorded", code, paused: pause, inbox };
}

/** Favoris récents lus par l'extension : un message par membre et par article, selon les réglages du vendeur. */
async function queueFavorites(ctx: OrgContext, connectionId: string, favorites: NonNullable<z.infer<typeof extensionAutoReport>["favorites"]>, now: Date): Promise<void> {
  const auto = await withOrg(ctx, (tx) => repos.extensionAutos.byConnection(tx, connectionId));
  // Jamais les favoris d'avant l'activation : le vendeur ne s'attend pas à écrire à tout son historique.
  const oldest = Math.max(now.getTime() - FAVORITES_MAX_AGE_HOURS * 3_600_000, auto?.enabledAt ? new Date(auto.enabledAt).getTime() : now.getTime());
  for (const f of favorites) {
    const at = f.at ? new Date(f.at).getTime() : NaN;
    if (!(at >= oldest)) continue;
    try {
      await withOrg(ctx, (tx) => favoritesRelanceTx(ctx, tx, { connectionId, buyerHandle: f.buyerHandle, buyerMemberId: f.buyerMemberId, itemExternalRef: f.itemExternalRef, itemTitle: f.itemTitle, canOpen: true }, true));
    } catch (err) {
      // Réglage coupé, type d'article exclu, compte hors périmètre : ce favori est laissé, les autres continuent.
      if (!(err instanceof AppError)) throw err;
    }
  }
}
