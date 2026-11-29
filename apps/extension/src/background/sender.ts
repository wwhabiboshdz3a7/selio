import { isSupportedUrl } from "../shared/messages";
import { urlMatchesAnyPattern } from "../shared/site-bridge";

/** Ce que le service worker sait de l'expéditeur d'un message (sous-ensemble de chrome.runtime.MessageSender). */
export interface SenderInfo {
  id?: string;
  url?: string;
  /** Origine du cadre expéditeur (Chrome 80+), quand le navigateur la fournit. */
  origin?: string;
  /** 0 : cadre principal de l'onglet. */
  frameId?: number;
  tab?: { url?: string } | undefined;
}

/**
 * D'où vient un message :
 * - `extension` : une page servie par l'extension elle-même (popup, options — la page d'options s'ouvre DANS UN
 *   ONGLET, c'est donc l'adresse de la page qui fait foi, pas l'absence d'onglet) ;
 * - `vinted` : le script de l'extension dans un onglet Vinted pris en charge ;
 * - `selio` : le script de l'extension sur le site Selio (origines déclarées dans le manifeste pour `selio-site.js`),
 *   cadre principal seulement. Seul ce script peut transmettre un jeton d'association automatique.
 * Un script de page Vinted a l'adresse de Vinted : il ne peut se faire passer ni pour une page de l'extension ni
 * pour le site Selio. Une page web ordinaire ne peut écrire au service worker que par un script de l'extension
 * (aucun `externally_connectable`).
 */
export type SenderKind = "extension" | "vinted" | "selio";

export interface ExtensionIdentity {
  id: string;
  baseUrl: string;
  /** Motifs d'adresse du site Selio (manifeste, script `selio-site.js`). */
  selioPatterns: readonly string[];
}

export function senderKind(sender: SenderInfo, ext: ExtensionIdentity): SenderKind | null {
  if (sender.id !== ext.id || !sender.url) return null;
  if (sender.url.startsWith(ext.baseUrl)) return "extension";
  // Scripts de page : cadre principal d'un onglet seulement.
  if (!sender.tab || (sender.frameId !== undefined && sender.frameId !== 0)) return null;
  const tabUrl = sender.tab.url ?? sender.url;
  if (sender.origin !== undefined) {
    try {
      if (new URL(sender.url).origin !== sender.origin) return null;
    } catch {
      return null;
    }
  }
  if (isSupportedUrl(sender.url) && isSupportedUrl(tabUrl)) return "vinted";
  if (urlMatchesAnyPattern(sender.url, ext.selioPatterns) && urlMatchesAnyPattern(tabUrl, ext.selioPatterns)) return "selio";
  return null;
}

/** Compatibilité : `true` exige un onglet Vinted, `false` une page de l'extension. */
export function senderAllowed(sender: SenderInfo, requireSupportedTab: boolean, ext: { id: string; baseUrl: string }): boolean {
  const kind = senderKind(sender, { ...ext, selioPatterns: [] });
  return requireSupportedTab ? kind === "vinted" : kind === "extension";
}
