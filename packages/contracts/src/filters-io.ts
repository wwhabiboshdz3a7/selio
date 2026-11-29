import { z } from "zod";
import { id, nonNegCents, rate } from "./common";
import { autoBuySettings, radarSettings } from "./org";
import { radarCriteria, radarSource } from "./radar";

/**
 * Export et import des filtres : recherches de Selio Bot (avec les paramètres du bot) et filtres suivis
 * de Selio Track. Le JSON est complet et réimportable ; le CSV sert aux tableurs (formules neutralisées
 * à l'export, `toCsv` de @selio/domain). Un fichier importé est une donnée NON FIABLE : revalidé ligne par
 * ligne, jamais exécuté, textes nettoyés ; l'aperçu ne crée rien, la confirmation relit le fichier.
 *
 * Ce qui n'est JAMAIS exporté ni importé : identifiants internes, compte Achat lu (`connectionId`),
 * priorité de l'achat automatique, activation de l'achat automatique (interrupteurs fermés par défaut).
 */

export const FILTERS_EXPORT_FORMAT = "selio.filters";
export const FILTERS_EXPORT_VERSION = 1;
/** Taille d'un fichier importé (JSON ou CSV) : 2 Mo au plus, comme le fichier RGPD de la migration. */
export const FILTERS_IMPORT_MAX_BYTES = 2_000_000;
/** Lignes lues dans un fichier importé : au-delà, le reste est ignoré et signalé. */
export const FILTERS_IMPORT_MAX_ROWS = 1000;
/** Éléments d'une action groupée (tout sélectionner sur 300 filtres et plus). */
export const FILTERS_BULK_MAX = 1000;

export const FILTER_TARGETS = ["bot", "track"] as const;
export const filterTarget = z.enum(FILTER_TARGETS);
export type FilterTarget = z.infer<typeof filterTarget>;
export const FILTER_TARGET_LABELS: Record<FilterTarget, string> = { bot: "Selio Bot", track: "Selio Track" };

/** Portée d'un export : Selio Bot (recherches et paramètres), Selio Track (filtres suivis), ou les deux. */
export const FILTERS_EXPORT_SCOPES = ["bot", "track", "all"] as const;
export const filtersExportScope = z.enum(FILTERS_EXPORT_SCOPES);
export type FiltersExportScope = z.infer<typeof filtersExportScope>;
export const FILTERS_EXPORT_FORMATS = ["json", "csv"] as const;
export const filtersExportFormat = z.enum(FILTERS_EXPORT_FORMATS);
export type FiltersExportFormat = z.infer<typeof filtersExportFormat>;

/** Recherche de Selio Bot exportée : critères et réglages réutilisables, rien de propre à l'organisation. */
export const botSearchExport = z.object({
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean().default(true),
  criteria: radarCriteria.default({}),
  budgetCents: nonNegCents.default(20000),
  targetMarginRate: rate.default(0.4),
  targetMarginCents: nonNegCents.default(1000),
  source: radarSource.default("demo"),
});
export type BotSearchExport = z.infer<typeof botSearchExport>;

/** Filtre Track exporté. */
export const trackFilterExport = z.object({
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean().default(true),
  criteria: radarCriteria.default({}),
});
export type TrackFilterExport = z.infer<typeof trackFilterExport>;

/**
 * Paramètres du bot exportés : alertes et rythme de lecture, limites de l'achat automatique. JAMAIS son
 * activation (`enabled`), son compte Achat ni sa traçabilité : un import ne peut pas ouvrir l'achat automatique.
 */
export const botSettingsExport = z.object({
  radar: radarSettings.partial().optional(),
  autoBuy: autoBuySettings.pick({ threshold: true, dailyCapCents: true, maxItemCents: true, cancelWindowMinutes: true }).partial().optional(),
});
export type BotSettingsExport = z.infer<typeof botSettingsExport>;

/** Fichier JSON d'export, complet et réimportable. */
export const filtersExportFile = z.object({
  format: z.literal(FILTERS_EXPORT_FORMAT),
  version: z.number().int().min(1).max(FILTERS_EXPORT_VERSION),
  exportedAt: z.string().max(40).optional(),
  bot: z.object({
    searches: z.array(z.unknown()).max(FILTERS_IMPORT_MAX_ROWS * 2).default([]),
    settings: z.unknown().optional(),
  }).optional(),
  track: z.object({
    filters: z.array(z.unknown()).max(FILTERS_IMPORT_MAX_ROWS * 2).default([]),
  }).optional(),
});
export type FiltersExportFile = z.infer<typeof filtersExportFile>;

/** Fichier à importer (lu par le navigateur, revalidé par le serveur). `target` : cible des lignes sans colonne « cible ». */
export const filtersImportInput = z.object({
  fileName: z.string().trim().max(200).default(""),
  content: z.string().max(FILTERS_IMPORT_MAX_BYTES),
  target: filterTarget.default("bot"),
  /** Appliquer les paramètres du bot trouvés dans le fichier (export JSON de Selio). */
  applySettings: z.boolean().default(false),
});
export type FiltersImportInput = z.input<typeof filtersImportInput>;

/** Action groupée sur des recherches (Selio Bot) ou des filtres (Selio Track). */
export const FILTER_BULK_ACTIONS = ["enable", "disable", "delete", "duplicate"] as const;
export const filterBulkAction = z.enum(FILTER_BULK_ACTIONS);
export type FilterBulkAction = z.infer<typeof filterBulkAction>;
export const filtersBulkInput = z.object({
  action: filterBulkAction,
  ids: z.array(id).min(1, "Sélectionnez au moins un filtre.").max(FILTERS_BULK_MAX, `${FILTERS_BULK_MAX} filtres au plus par action.`),
});
export type FiltersBulkInput = z.input<typeof filtersBulkInput>;

export interface FiltersBulkResult {
  action: FilterBulkAction;
  /** Éléments traités (créés pour « dupliquer »). */
  done: number;
  ids: string[];
  /** Refusés, avec la raison (quota de l'offre, introuvable…). */
  refused: { id: string; reason: string }[];
}

/** État d'une ligne de l'aperçu. */
export const FILTER_IMPORT_STATUSES = ["ready", "duplicate", "error", "over_quota"] as const;
export type FilterImportStatus = (typeof FILTER_IMPORT_STATUSES)[number];
export const FILTER_IMPORT_STATUS_LABELS: Record<FilterImportStatus, string> = {
  ready: "Prêt",
  duplicate: "Doublon",
  error: "Erreur",
  over_quota: "Hors limite de l'offre",
};

export interface FilterImportPreviewRow {
  /** Ligne du fichier (CSV : en-tête = 1) ou rang dans le JSON (à partir de 1). */
  line: number;
  target: FilterTarget;
  name: string;
  status: FilterImportStatus;
  /** Résumé lisible des critères (marques, tailles, mots-clés, prix max). */
  summary: string;
  errors: string[];
  warnings: string[];
}

export interface FiltersImportPreview {
  fileName: string;
  /** « selio » : export JSON de Selio ; « json » / « csv » : fichier générique reconnu ; « unknown » : rien de reconnu. */
  format: "selio" | "json" | "csv" | "unknown";
  rows: FilterImportPreviewRow[];
  counts: { total: number; ready: number; duplicates: number; errors: number; overQuota: number; bot: number; track: number };
  /** Selio Track : place restante dans l'offre (null : Track non compris). */
  track: { available: boolean; used: number; quota: number; remaining: number; plan: string };
  /** Paramètres du bot trouvés (export JSON de Selio) : réglages qui seraient appliqués. */
  settings: { found: boolean; fields: string[] };
  warnings: string[];
  /** Lignes ignorées au-delà de FILTERS_IMPORT_MAX_ROWS. */
  truncated: boolean;
}

export interface FiltersImportResult {
  created: { bot: number; track: number };
  skipped: { duplicates: number; errors: number; overQuota: number };
  settingsApplied: string[];
  messages: string[];
}
