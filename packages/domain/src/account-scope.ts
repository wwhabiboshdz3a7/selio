/**
 * Sélecteur de compte commun (négociation, messages aux favoris, relances, et stock côté Agent A).
 *
 * - `selectableAccounts` : les SEULS comptes proposés — Vinted, réellement connectés (statut « connected » ou
 *   « degraded » : relié mais avec un avertissement), jamais un compte Perso (Selio n'y agit jamais), jamais un
 *   compte inventé ou déconnecté.
 * - `inAccountScope` : une liste vide veut dire « tous les comptes » ; sinon seuls les comptes cochés.
 *   Un message sans compte connu reste traité (on ne bloque pas ce qu'on ne sait pas rattacher).
 */
export interface ScopableAccount {
  id: string;
  provider: string;
  status: string;
  usage: string;
}

export const SELECTABLE_STATUSES = ["connected", "degraded"] as const;

export function selectableAccounts<T extends ScopableAccount>(accounts: readonly T[]): T[] {
  return accounts.filter((a) => a.provider === "vinted" && (SELECTABLE_STATUSES as readonly string[]).includes(a.status) && a.usage !== "personal");
}

export function inAccountScope(scope: readonly string[] | null | undefined, connectionId: string | null | undefined): boolean {
  if (!scope || scope.length === 0) return true;
  if (!connectionId) return true;
  return scope.includes(connectionId);
}

/** Retire d'une sélection les comptes qui ne sont plus sélectionnables (déconnectés, supprimés, passés en Perso). */
export function cleanScope(scope: readonly string[], accounts: readonly ScopableAccount[]): string[] {
  const ok = new Set(selectableAccounts(accounts).map((a) => a.id));
  return scope.filter((id) => ok.has(id));
}
