import { z } from "zod";

/**
 * Association automatique depuis le site Selio (extension 0.3.0).
 *
 * 1. Le script `selio-site.js` n'est déclaré dans le manifeste QUE pour l'origine du site Selio (fixée au build,
 *    plus localhost en développement). Il marque la page (`data-selio-extension`) et répond aux `ping` de
 *    l'application par un `hello` (version, associée ou non, organisation) — jamais de jeton.
 * 2. L'application connectée demande un jeton à l'API (session par cookie) et le remet par `window.postMessage`
 *    restreint à SA PROPRE origine. Le script n'accepte que les messages de la même fenêtre et de la même origine.
 * 3. Le service worker revérifie l'expéditeur (`senderKind` = « selio », cadre principal, origine déclarée) et
 *    l'adresse de l'API (même origine que le site, ou origine déclarée dans `host_permissions`), puis associe comme
 *    la page d'options.
 */
export const EXT_SOURCE = "selio-extension";
export const APP_SOURCE = "selio-app";
/** Attribut posé sur <html> par le script de l'extension (détection sans message). */
export const PRESENCE_ATTRIBUTE = "data-selio-extension";

const requestId = z.string().regex(/^[a-zA-Z0-9_-]{6,64}$/);

/** Messages de la page du site Selio vers le script de l'extension. */
export const fromSelioPage = z.discriminatedUnion("type", [
  z.object({ source: z.literal(APP_SOURCE), type: z.literal("ping") }),
  z.object({
    source: z.literal(APP_SOURCE),
    type: z.literal("pair"),
    requestId,
    token: z.string().min(20).max(200).regex(/^slx_[a-z0-9]{4,8}\.[A-Za-z0-9_-]{16,}$/),
    apiBaseUrl: z.string().url().max(300).refine((u) => /^https?:\/\//i.test(u), "URL http(s) requise"),
  }),
  /** « Activer l'extension » : ouvre la page de l'extension où l'autorisation du navigateur est demandée. */
  z.object({ source: z.literal(APP_SOURCE), type: z.literal("activate"), requestId }),
]);
export type FromSelioPage = z.infer<typeof fromSelioPage>;

export interface SiteHello {
  source: typeof EXT_SOURCE;
  type: "hello";
  version: string;
  paired: boolean;
  /** Organisation associée (pour réassocier si la personne a changé d'organisation). */
  orgId: string | null;
  /** Le jeton a été refusé par l'API (révoqué, expiré) : une nouvelle association est attendue. */
  rejected: boolean;
  /** Une association attend l'autorisation du navigateur (bouton « Activer l'extension »). */
  needsPermission: boolean;
}

export interface SitePairResult {
  source: typeof EXT_SOURCE;
  type: "pairResult";
  requestId: string;
  ok: boolean;
  code: string | null;
  message: string | null;
  orgName: string | null;
}

/** Motif d'adresse du manifeste, sans joker d'hôte : `https://selio.example/*`, `http://localhost/*`. */
const PATTERN = /^(https?):\/\/([a-z0-9.-]+)\/\*$/;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * Adresse couverte par un motif : même schéma et même hôte. En https, port par défaut seulement ; en http,
 * seulement localhost ou 127.0.0.1 (développement), sur n'importe quel port comme le fait Chrome.
 */
export function urlMatchesPattern(url: string | undefined, pattern: string): boolean {
  const m = PATTERN.exec(pattern);
  if (!m || !url) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (u.protocol !== `${m[1]}:` || u.hostname !== m[2]) return false;
  if (u.protocol === "https:") return u.port === "";
  return LOCAL_HOSTS.has(u.hostname);
}

export function urlMatchesAnyPattern(url: string | undefined, patterns: readonly string[]): boolean {
  return patterns.some((p) => urlMatchesPattern(url, p));
}

/** Motifs du site Selio : ceux du script `selio-site.js` dans le manifeste. */
export function selioPatternsOf(manifest: { content_scripts?: { matches?: string[]; js?: string[] }[] }): string[] {
  return (manifest.content_scripts ?? []).filter((cs) => (cs.js ?? []).includes("selio-site.js")).flatMap((cs) => cs.matches ?? []);
}

/**
 * Adresse d'API acceptée d'une association automatique : la même origine que le site (relais /api/*), ou une
 * origine déclarée au build dans `host_permissions`. Jamais une adresse libre choisie par une page.
 */
export function apiBaseAllowed(apiBaseUrl: string, siteUrl: string, hostPatterns: readonly string[]): boolean {
  let api: URL;
  let site: URL;
  try {
    api = new URL(apiBaseUrl);
    site = new URL(siteUrl);
  } catch {
    return false;
  }
  if (api.username || api.password || api.search || api.hash) return false;
  if (api.origin === site.origin) return true;
  return urlMatchesAnyPattern(apiBaseUrl, hostPatterns);
}
