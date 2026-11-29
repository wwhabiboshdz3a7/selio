import {
  MIGRATION_ZIP_MAX_BYTES, MIGRATION_ZIP_MAX_ENTRIES, MIGRATION_ZIP_MAX_FILE_BYTES, MIGRATION_ZIP_MAX_RATIO, MIGRATION_ZIP_MAX_READ_FILES, MIGRATION_ZIP_MAX_TOTAL_BYTES,
  type BotSettingsExport, type FilterTarget, type MigrationZipFileReport,
} from "@selio/contracts";
import { parseCsv } from "./csv";
import { headerKey, parseFiltersFile, type FilterRowDraft, type SearchUrlParser } from "./filters-io";
import { matchCatalog, parseRgpdExport, type MigrationCandidate } from "./migration";
import { sanitizeUntrustedText } from "./untrusted";
import { ZipEntryError, extractZipEntry, listZipEntries, type ZipLimits } from "./zip";

/**
 * Archive ZIP remise par un autre outil (Bleam, V-Tools…) : un dossier de fichiers JSON, CSV, TXT, parfois
 * des images. Chaque fichier est classé SANS rien supposer de l'outil d'origine :
 * - export JSON de Selio → filtres et paramètres du bot ;
 * - recherches / filtres (CSV ou JSON avec des colonnes url, mots-clés, marques, tailles, prix…) → aperçu
 *   d'import des filtres (adresse Vinted convertie par `parseUrl`) ;
 * - modèles de messages (nom + texte) et réglages « libellé / valeur » (négociation, messages…) → candidats
 *   de la migration des réglages (catalogue des équivalences, aucune IA) ;
 * - images : listées, jamais lues ; le reste : « non reconnu », avec le nom du fichier. Jamais d'erreur
 *   pour un fichier : seule une archive dangereuse est refusée entière (`ZipSafetyError`).
 */

export const MIGRATION_ZIP_LIMITS: ZipLimits = {
  maxArchiveBytes: MIGRATION_ZIP_MAX_BYTES,
  maxEntries: MIGRATION_ZIP_MAX_ENTRIES,
  maxFileBytes: MIGRATION_ZIP_MAX_FILE_BYTES,
  maxTotalBytes: MIGRATION_ZIP_MAX_TOTAL_BYTES,
  maxRatio: MIGRATION_ZIP_MAX_RATIO,
};

const TEXT_EXT = /\.(json|csv|tsv|txt)$/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|heic|heif|bmp|avif)$/i;
const SYSTEM_PATH = /(^|\/)(__MACOSX\/|\.[^/]*$|Thumbs\.db$|desktop\.ini$)/i;

export interface MigrationZipAnalysis {
  files: MigrationZipFileReport[];
  /** Réglages candidats (catalogue des équivalences), tous fichiers confondus. */
  settingsCandidates: MigrationCandidate[];
  filterRows: FilterRowDraft[];
  /** Paramètres du bot trouvés dans un export JSON de Selio. */
  botSettings: BotSettingsExport | null;
  warnings: string[];
}

const TEMPLATE_TEXT_KEYS = new Set(["message", "messages", "texte", "text", "content", "contenu", "template", "modele", "body", "corps", "reponse"]);
const TEMPLATE_NAME_KEYS = new Set(["nom", "name", "titre", "title", "label", "libelle", "type", "cle", "key", "situation", "declencheur"]);

/** Modèles de messages : objets (ou lignes CSV) « nom + texte ». */
function templateCandidates(text: string): MigrationCandidate[] {
  const out: MigrationCandidate[] = [];
  const push = (name: unknown, body: unknown) => {
    if (typeof name !== "string" || typeof body !== "string") return;
    const label = sanitizeUntrustedText(name, 120);
    const value = sanitizeUntrustedText(body, 600);
    if (label && value && out.length < 200) out.push({ sourceLabel: label, sourceValue: value });
  };
  const trimmed = text.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    let data: unknown;
    try {
      data = JSON.parse(trimmed);
    } catch {
      return [];
    }
    const list = Array.isArray(data) ? data : data && typeof data === "object" ? Object.values(data as Record<string, unknown>).find(Array.isArray) ?? [] : [];
    for (const item of list as unknown[]) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const entries = Object.entries(item as Record<string, unknown>);
      const nameEntry = entries.find(([k]) => TEMPLATE_NAME_KEYS.has(headerKey(k)));
      const textEntry = entries.find(([k]) => TEMPLATE_TEXT_KEYS.has(headerKey(k)));
      if (nameEntry && textEntry) push(nameEntry[1], textEntry[1]);
    }
    return out;
  }
  const table = parseCsv(text.slice(0, 2_000_000));
  const header = (table[0] ?? []).map(headerKey);
  const ni = header.findIndex((h) => TEMPLATE_NAME_KEYS.has(h));
  const ti = header.findIndex((h) => TEMPLATE_TEXT_KEYS.has(h));
  if (ni < 0 || ti < 0 || header.length > 6) return [];
  for (const row of table.slice(1)) push(row[ni], row[ti]);
  return out;
}

/** Lit l'archive et classe chaque fichier. Lance `ZipSafetyError` pour une archive à refuser entière. */
export function analyzeMigrationZip(buf: Uint8Array, opts: { parseUrl?: SearchUrlParser; target?: FilterTarget; limits?: ZipLimits } = {}): MigrationZipAnalysis {
  const limits = opts.limits ?? MIGRATION_ZIP_LIMITS;
  const listing = listZipEntries(buf, limits);
  const files: MigrationZipFileReport[] = listing.skipped.map((s) => ({ path: s.path, kind: "ignored", count: 0, detail: s.reason }));
  const settingsCandidates: MigrationCandidate[] = [];
  const filterRows: FilterRowDraft[] = [];
  const warnings: string[] = [];
  let botSettings: BotSettingsExport | null = null;
  const budget = { remaining: limits.maxTotalBytes };
  const decoder = new TextDecoder("utf-8");
  let read = 0;
  for (const entry of listing.entries) {
    const path = entry.path;
    if (SYSTEM_PATH.test(path)) {
      files.push({ path, kind: "ignored", count: 0, detail: "fichier système ignoré" });
      continue;
    }
    if (IMAGE_EXT.test(path)) {
      files.push({ path, kind: "image", count: 0, detail: "image listée, jamais lue" });
      continue;
    }
    if (!TEXT_EXT.test(path)) {
      files.push({ path, kind: "unknown", count: 0, detail: "type de fichier non pris en charge (JSON, CSV, TXT seulement)" });
      continue;
    }
    if (read >= MIGRATION_ZIP_MAX_READ_FILES) {
      files.push({ path, kind: "ignored", count: 0, detail: `non lu : ${MIGRATION_ZIP_MAX_READ_FILES} fichiers texte au plus par archive` });
      continue;
    }
    let data: Uint8Array;
    try {
      data = extractZipEntry(buf, entry, limits, budget);
    } catch (e) {
      if (e instanceof ZipEntryError) {
        files.push({ path, kind: "unknown", count: 0, detail: e.message });
        continue;
      }
      throw e;
    }
    read++;
    const text = sanitizeUntrustedText(decoder.decode(data).replace(/^﻿/, ""), limits.maxFileBytes);
    if (!text.trim()) {
      files.push({ path, kind: "unknown", count: 0, detail: "fichier vide" });
      continue;
    }
    const filters = parseFiltersFile(text, { parseUrl: opts.parseUrl, target: opts.target, origin: path, maxRows: Math.max(0, 1000 - filterRows.length) });
    if (filters.format !== "unknown" && filters.rows.length > 0) {
      filterRows.push(...filters.rows);
      if (filters.settings) botSettings = filters.settings;
      const errors = filters.rows.filter((r) => r.errors.length > 0).length;
      files.push({ path, kind: filters.format === "selio" ? "selio_export" : "filters", count: filters.rows.length - errors, detail: errors ? `${errors} ligne(s) en erreur` : "" });
      if (filters.truncated) warnings.push(`${path} : 1 000 filtres au plus sont lus.`);
      continue;
    }
    const templates = templateCandidates(text);
    if (templates.length > 0) {
      settingsCandidates.push(...templates.slice(0, Math.max(0, 500 - settingsCandidates.length)));
      const known = templates.filter((t) => matchCatalog(t.sourceLabel)).length;
      files.push({ path, kind: "templates", count: templates.length, detail: known < templates.length ? `${templates.length - known} modèle(s) sans équivalent connu` : "" });
      continue;
    }
    const settings = parseRgpdExport(text);
    const matched = settings.candidates.filter((c) => matchCatalog(c.sourceLabel));
    if (matched.length > 0) {
      settingsCandidates.push(...settings.candidates.slice(0, Math.max(0, 500 - settingsCandidates.length)));
      files.push({ path, kind: "settings", count: matched.length, detail: "" });
      continue;
    }
    files.push({ path, kind: "unknown", count: 0, detail: "non reconnu : aucun filtre ni réglage connu" });
  }
  if (files.length === 0) warnings.push("Archive vide.");
  return { files, settingsCandidates, filterRows, botSettings, warnings };
}

/** Décode le base64 d'une archive (lettres, chiffres, + / = seulement) ; null si invalide ou trop lourd. */
export function decodeBase64Archive(b64: string, maxBytes = MIGRATION_ZIP_MAX_BYTES): Uint8Array | null {
  const s = b64.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4 !== 0) return null;
  if ((s.length / 4) * 3 > maxBytes + 3) return null;
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.length <= maxBytes ? out : null;
}
