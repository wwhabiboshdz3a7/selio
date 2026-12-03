import { inAccountScope, selectableAccounts, type ScopableAccount } from "./account-scope";

/**
 * Stock auto : « Remettre en ligne les articles vendus ? » (réglage `automation.stock`).
 *
 * Quand un article coché se vend, Selio crée un nouvel article identique (mêmes photos, titre, description, prix)
 * et le fait publier sur le même compte Vinted. Cette fonction dit seulement SI on le fait, et sur quel compte.
 */
export interface RelistSettings {
  enabled: boolean;
  connectionIds: readonly string[];
  itemIds: readonly string[];
}

export interface RelistableItem {
  id: string;
  connectionId: string | null;
  photos: readonly unknown[];
  listedPriceCents: number | null;
}

export type RelistDecision =
  | { relist: true; connectionId: string }
  | { relist: false; reason: "off" | "not_selected" | "no_account" | "out_of_scope" | "no_photo" | "no_price" };

export const RELIST_SKIP_REASONS: Record<Exclude<RelistDecision, { relist: true }>["reason"], string> = {
  off: "Remise en ligne coupée.",
  not_selected: "Article non coché.",
  no_account: "Aucun compte Vinted connecté pour cet article.",
  out_of_scope: "Le compte de l'article n'est pas parmi les comptes choisis.",
  no_photo: "Article sans photo : Vinted refuse la publication.",
  no_price: "Article sans prix.",
};

/** Comptes qui peuvent republier : Vinted connectés, de vente (un compte achat ne vend rien). */
export function relistAccounts<T extends ScopableAccount>(accounts: readonly T[]): T[] {
  return selectableAccounts(accounts).filter((a) => a.usage === "sale");
}

/** `stockScope` : comptes concernés de la gestion de stock (sélecteur commun) ; vide = tous. */
export function relistDecision(settings: RelistSettings, item: RelistableItem, accounts: readonly ScopableAccount[], stockScope: readonly string[] = []): RelistDecision {
  if (!settings.enabled) return { relist: false, reason: "off" };
  if (!settings.itemIds.includes(item.id)) return { relist: false, reason: "not_selected" };
  const usable = relistAccounts(accounts);
  // Compte de l'article, sinon le seul compte de vente relié (même règle que « Publier sur Vinted »).
  const connectionId = item.connectionId && usable.some((a) => a.id === item.connectionId) ? item.connectionId : usable.length === 1 ? usable[0]!.id : null;
  if (!connectionId) return { relist: false, reason: "no_account" };
  if (settings.connectionIds.length > 0 && !settings.connectionIds.includes(connectionId)) return { relist: false, reason: "out_of_scope" };
  if (!inAccountScope(stockScope, connectionId)) return { relist: false, reason: "out_of_scope" };
  if (item.photos.length === 0) return { relist: false, reason: "no_photo" };
  if (!item.listedPriceCents) return { relist: false, reason: "no_price" };
  return { relist: true, connectionId };
}

/** Le nouvel article prend la place du vendu dans la liste cochée (il sera remis en ligne à sa vente aussi). */
export function replaceRelisted(itemIds: readonly string[], soldId: string, newId: string): string[] {
  return itemIds.map((id) => (id === soldId ? newId : id));
}
