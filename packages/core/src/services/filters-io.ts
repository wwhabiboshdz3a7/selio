import {
  PLAN_LABELS, TRACK_UNAVAILABLE_MESSAGE, filtersExportFormat, filtersExportScope, filtersImportInput, isPlan, quotasForPlan, radarSearchCreate,
  type BotSettingsExport, type FiltersImportPreview, type FiltersImportResult, type Organization, type RadarCriteria,
} from "@selio/contracts";
import { buildSearchUrl, parseSearchUrl } from "@selio/connectors/vinted-adapter";
import { repos, type Tx } from "@selio/db";
import { botSettingsFields, buildFiltersExport, can, classifyFilterRows, filterCriteriaKey, filtersToCsv, parseFiltersFile, type ClassifiedRow, type FilterRowDraft, type ParsedFiltersFile, type SearchUrlParser } from "@selio/domain";
import { AppError, nowIso, requireAction, withOrg, type OrgContext } from "../context";
import { createFilterTx, fingerprintOf, lockTrackFilters, trackQuotaTx } from "./track";

/**
 * Export et import des filtres (Selio Bot : recherches et paramètres du bot ; Selio Track : filtres suivis).
 *
 * - Export JSON complet et réimportable, CSV pour les tableurs (formules neutralisées). Jamais exportés :
 *   identifiants, compte Achat lu, priorité, activation de l'achat automatique.
 * - Import en deux temps : APERÇU (rien n'est créé : lignes reconnues, doublons, erreurs ligne par ligne,
 *   limite de l'offre), puis CONFIRMATION, qui relit le fichier (l'aperçu n'est jamais cru sur parole) et crée
 *   tout dans UNE transaction de l'organisation (RLS), avec un journal d'audit `filters.imported`.
 * - Quotas : Selio Track garde sa limite de filtres suivis (5 en Pro, 25 en Agence, contrôlée sous le verrou
 *   des filtres) ; au-delà, les lignes sont « hors limite de l'offre », jamais créées. Selio Bot n'a pas de
 *   limite de recherches dans l'offre. Un import ne peut ni ouvrir l'achat automatique ni changer de compte Achat.
 */

/** Conversion des adresses Vinted : `parseSearchUrl` du connecteur (aucune requête, liste fermée de domaines). */
export const searchUrlParser: SearchUrlParser = (url) => parseSearchUrl(url);

export interface FiltersExportFile {
  fileName: string;
  contentType: string;
  body: string;
}

function botSettingsOf(org: Organization): BotSettingsExport {
  const a = org.settings.autoBuy;
  return { radar: { ...org.settings.radar }, autoBuy: { threshold: a.threshold, dailyCapCents: a.dailyCapCents, maxItemCents: a.maxItemCents, cancelWindowMinutes: a.cancelWindowMinutes } };
}

const safeSearchUrl = (c: RadarCriteria) => buildSearchUrl(c);

export async function exportFilters(ctx: OrgContext, raw: { scope?: unknown; format?: unknown } = {}): Promise<FiltersExportFile> {
  const scope = filtersExportScope.catch("bot").parse(raw.scope ?? "bot");
  const format = filtersExportFormat.catch("json").parse(raw.format ?? "json");
  if (scope !== "track") requireAction(ctx, "radar.read");
  if (scope !== "bot") requireAction(ctx, "analytics.read");
  return withOrg(ctx, async (tx) => {
    const org = await repos.orgs.byId(tx, ctx.orgId);
    const searches = scope === "track" ? null : await repos.searches.list(tx);
    const trackFilters = scope === "bot" ? null : await repos.trackFilters.list(tx);
    const exportedAt = nowIso(ctx);
    const day = exportedAt.slice(0, 10);
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "filters.exported", targetType: "organization", targetId: ctx.orgId, meta: { scope, format, bot: searches?.length ?? 0, track: trackFilters?.length ?? 0 }, ip: ctx.ip });
    const name = scope === "bot" ? "selio-bot-recherches" : scope === "track" ? "selio-track-filtres" : "selio-filtres";
    if (format === "csv") return { fileName: `${name}-${day}.csv`, contentType: "text/csv; charset=utf-8", body: filtersToCsv({ searches, trackFilters }, { searchUrl: safeSearchUrl }) };
    const file = buildFiltersExport({ exportedAt, searches, trackFilters, settings: searches ? botSettingsOf(org) : null });
    return { fileName: `${name}-${day}.json`, contentType: "application/json; charset=utf-8", body: JSON.stringify(file, null, 2) };
  });
}

interface TrackRoom {
  available: boolean;
  used: number;
  quota: number;
  remaining: number;
  plan: string;
}

async function trackRoomTx(tx: Tx): Promise<TrackRoom> {
  const sub = await repos.subscriptions.get(tx);
  const plan = sub?.plan ?? "free";
  const quota = await trackQuotaTx(tx);
  const used = await repos.trackFilters.count(tx);
  return { available: quota > 0, used, quota, remaining: Math.max(0, quota - used), plan };
}

function quotaMessage(room: TrackRoom): string {
  const label = isPlan(room.plan) ? PLAN_LABELS[room.plan] : room.plan;
  const upsell = room.plan === "pro" ? ` L'offre Agence en suit ${quotasForPlan("agence").trackFiltersFollowed}.` : "";
  return `Limite de votre offre atteinte (${label} : ${room.quota} filtres Track suivis) : ce filtre n'est pas importé.${upsell}`;
}

/** Statut de chaque ligne face aux filtres de l'organisation (dans la transaction). */
export async function classifyRowsTx(tx: Tx, rows: readonly FilterRowDraft[]): Promise<{ classified: ClassifiedRow[]; room: TrackRoom }> {
  const room = await trackRoomTx(tx);
  const botKeys = new Set((await repos.searches.list(tx)).map((s) => filterCriteriaKey(s.criteria)));
  const trackKeys = new Set((await repos.trackFilters.list(tx)).map((f) => f.fingerprint));
  const classified = classifyFilterRows(rows, {
    botKeys, trackKeys, trackKeyOf: (c) => fingerprintOf(c),
    track: { available: room.available, remaining: room.remaining, unavailableMessage: TRACK_UNAVAILABLE_MESSAGE, quotaMessage: quotaMessage(room) },
  });
  return { classified, room };
}

/** Aperçu à partir de lignes déjà lues (fichier ou archive de migration). */
export async function previewParsedTx(tx: Tx, parsed: ParsedFiltersFile, fileName: string): Promise<FiltersImportPreview> {
  const { classified, room } = await classifyRowsTx(tx, parsed.rows);
  const count = (s: string) => classified.filter((r) => r.status === s).length;
  return {
    fileName: fileName.slice(0, 200), format: parsed.format,
    rows: classified.map(({ draft: _draft, ...row }) => row),
    counts: { total: classified.length, ready: count("ready"), duplicates: count("duplicate"), errors: count("error"), overQuota: count("over_quota"), bot: classified.filter((r) => r.target === "bot").length, track: classified.filter((r) => r.target === "track").length },
    track: room,
    settings: { found: parsed.settings !== null, fields: botSettingsFields(parsed.settings) },
    warnings: parsed.warnings, truncated: parsed.truncated,
  };
}

function parseInput(raw: unknown): { input: ReturnType<typeof filtersImportInput.parse>; parsed: ParsedFiltersFile } {
  const r = filtersImportInput.safeParse(raw ?? {});
  if (!r.success) throw new AppError("validation", r.error.issues[0]?.path.join(".") === "content" ? "Fichier trop lourd (2 Mo au plus) ou illisible." : "Fichier invalide", 400, r.error.flatten());
  const parsed = parseFiltersFile(r.data.content, { target: r.data.target, parseUrl: searchUrlParser });
  return { input: r.data, parsed };
}

export async function previewImport(ctx: OrgContext, raw: unknown): Promise<FiltersImportPreview> {
  requireAction(ctx, "radar.write");
  const { input, parsed } = parseInput(raw);
  return withOrg(ctx, (tx) => previewParsedTx(tx, parsed, input.fileName));
}

/**
 * Confirmation : relit le fichier, recrée l'aperçu sous le verrou des filtres Track, puis crée les lignes
 * « prêtes » (et seulement elles) dans une transaction. Paramètres du bot : appliqués sur demande
 * (`applySettings`), sans jamais toucher à l'activation ni au compte de l'achat automatique ; les limites de
 * l'achat automatique demandent le droit `purchase.execute` (titulaire).
 */
export async function importFilters(ctx: OrgContext, raw: unknown): Promise<FiltersImportResult> {
  requireAction(ctx, "radar.write");
  const { input, parsed } = parseInput(raw);
  if (parsed.format === "unknown") throw new AppError("validation", parsed.warnings[0] ?? "Aucun filtre reconnu dans ce fichier.", 400, { warnings: parsed.warnings });
  return withOrg(ctx, async (tx) => {
    if (parsed.rows.some((r) => r.target === "track")) await lockTrackFilters(tx);
    const { classified, room } = await classifyRowsTx(tx, parsed.rows);
    const created = { bot: 0, track: 0 };
    const skipped = { duplicates: 0, errors: 0, overQuota: 0 };
    const messages: string[] = [];
    for (const row of classified) {
      if (row.status === "duplicate") skipped.duplicates++;
      else if (row.status === "error") skipped.errors++;
      else if (row.status === "over_quota") skipped.overQuota++;
      if (row.status !== "ready") continue;
      const d = row.draft;
      if (d.target === "bot") {
        const s = radarSearchCreate.safeParse({ name: d.name, criteria: d.criteria, enabled: d.enabled, ...d.bot, priority: false, connectionId: null });
        if (!s.success) {
          skipped.errors++;
          continue;
        }
        await repos.searches.create(tx, { ...s.data, provider: s.data.source === "cloud" ? "vinted" : "demo" });
        created.bot++;
      } else {
        try {
          await createFilterTx(tx, ctx, { name: d.name, criteria: d.criteria, enabled: d.enabled }, room.quota);
          created.track++;
        } catch (e) {
          if (!(e instanceof AppError)) throw e;
          if (e.status === 402) skipped.overQuota++;
          else skipped.duplicates++;
        }
      }
    }
    const settingsApplied: string[] = [];
    if (input.applySettings && parsed.settings) {
      const org = await repos.orgs.byId(tx, ctx.orgId);
      const radar = { ...org.settings.radar, ...(parsed.settings.radar ?? {}) };
      let autoBuy = org.settings.autoBuy;
      settingsApplied.push(...Object.keys(parsed.settings.radar ?? {}));
      if (parsed.settings.autoBuy && Object.keys(parsed.settings.autoBuy).length > 0) {
        if (can(ctx.role, "purchase.execute")) {
          // Limites seulement : l'activation (`enabled`) et le compte Achat restent ceux de l'organisation.
          autoBuy = { ...autoBuy, ...parsed.settings.autoBuy, enabled: autoBuy.enabled, connectionId: autoBuy.connectionId };
          settingsApplied.push(...Object.keys(parsed.settings.autoBuy));
        } else messages.push("Limites de l'achat automatique non appliquées : réservées au titulaire du compte.");
      }
      await repos.orgs.update(tx, ctx.orgId, { settings: { ...org.settings, radar, autoBuy } });
    }
    if (created.bot + created.track === 0 && settingsApplied.length === 0) {
      throw new AppError("validation", "Aucun filtre à importer : toutes les lignes sont des doublons, en erreur ou hors limite de l'offre.", 400, { skipped });
    }
    if (skipped.overQuota > 0) messages.push(`${skipped.overQuota} filtre(s) Track non importé(s) : ${quotaMessage(room)}`);
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "filters.imported", targetType: "organization", targetId: ctx.orgId, meta: { format: parsed.format, created, skipped, settings: settingsApplied }, ip: ctx.ip });
    return { created, skipped, settingsApplied, messages };
  });
}
