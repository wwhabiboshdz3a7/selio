import { apiBaseAllowed } from "../shared/site-bridge";
import type { PendingPair, StoredConfig } from "../shared/storage";
import { PENDING_PAIR_TTL_MS } from "../shared/storage";

/**
 * Association du jeton (service worker) : depuis la page d'options (jeton collé, section « Avancé ») ou
 * automatiquement depuis le site Selio. Séparée de `service-worker.ts` pour être testée avec une API simulée.
 */
export interface PairDeps {
  /** L'extension peut déjà joindre cette origine (host_permissions du build, ou autorisation accordée). */
  hasOrigin(origin: string): Promise<boolean>;
  ping(apiBaseUrl: string, token: string): Promise<{ orgId?: string | null; orgName: string; scopes: string[] }>;
  /** Révocation de l'ancien jeton par lui-même (au mieux : une erreur n'empêche pas la nouvelle association). */
  revokeOwn(apiBaseUrl: string, token: string): Promise<void>;
  readConfig(): Promise<StoredConfig>;
  writeConfig(patch: Partial<StoredConfig>): Promise<StoredConfig>;
  writePending(p: PendingPair | null): Promise<void>;
  now(): number;
}

export type PairOutcome = { ok: true; orgName: string } | { ok: false; code: string; message: string };

/** Associe avec un jeton : ping de l'API, enregistrement, puis révocation de l'ancien jeton s'il diffère. */
export async function pairWithToken(deps: PairDeps, input: { apiBaseUrl: string; token: string; siteUrl: string | null; via: "site" | "manual" }): Promise<PairOutcome> {
  const apiBaseUrl = input.apiBaseUrl.replace(/\/+$/, "");
  let ping: Awaited<ReturnType<PairDeps["ping"]>>;
  try {
    ping = await deps.ping(apiBaseUrl, input.token);
  } catch (e) {
    const message = e instanceof Error ? e.message : "API Selio injoignable.";
    return { ok: false, code: (e as { code?: string }).code ?? "ping_failed", message };
  }
  const before = await deps.readConfig();
  await deps.writeConfig({ apiBaseUrl, token: input.token, orgId: ping.orgId ?? null, orgName: ping.orgName, scopes: ping.scopes, siteUrl: input.siteUrl ?? before.siteUrl, pairedVia: input.via, lastPingAt: new Date(deps.now()).toISOString(), lastError: null, tokenRejected: false, vintedAccounts: [] });
  await deps.writePending(null);
  if (before.token && before.apiBaseUrl && before.token !== input.token) await deps.revokeOwn(before.apiBaseUrl, before.token).catch(() => undefined);
  return { ok: true, orgName: ping.orgName };
}

/**
 * Association automatique demandée par le site Selio (expéditeur déjà vérifié : script de l'extension sur une
 * origine Selio déclarée, cadre principal). L'adresse de l'API doit être celle du site ou une origine déclarée au
 * build. Si le navigateur n'a pas encore l'accès à cette origine, l'association attend (stockage de session, 10 min)
 * le clic « Activer l'extension », qui ouvre la page de l'extension où l'autorisation est demandée.
 */
export async function pairFromSite(deps: PairDeps, input: { apiBaseUrl: string; token: string; siteUrl: string; hostPatterns: readonly string[] }): Promise<PairOutcome> {
  // Adresse non déclarée (site construit avec une autre adresse d'API) : repli sur le site lui-même, qui relaie
  // /api/* (Netlify). Jamais une adresse libre : seulement l'origine de la page Selio déjà vérifiée.
  let apiBaseUrl = input.apiBaseUrl;
  if (!apiBaseAllowed(apiBaseUrl, input.siteUrl, input.hostPatterns)) {
    apiBaseUrl = new URL(input.siteUrl).origin;
    if (!apiBaseAllowed(apiBaseUrl, input.siteUrl, input.hostPatterns)) return { ok: false, code: "api_not_allowed", message: "Adresse de l'API refusée : elle doit être celle du site Selio." };
  }
  const origin = new URL(apiBaseUrl).origin;
  const siteOrigin = new URL(input.siteUrl).origin;
  if (!(await deps.hasOrigin(origin))) {
    await deps.writePending({ apiBaseUrl, token: input.token, siteUrl: siteOrigin, expiresAt: deps.now() + PENDING_PAIR_TTL_MS });
    return { ok: false, code: "permission_required", message: "Le navigateur doit autoriser l'extension à joindre Selio : cliquez « Activer l'extension »." };
  }
  return pairWithToken(deps, { apiBaseUrl, token: input.token, siteUrl: siteOrigin, via: "site" });
}
