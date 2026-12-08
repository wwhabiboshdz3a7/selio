/**
 * Ordinateur du vendeur : Mac (touche ⌘) ou Windows / Linux (touche Ctrl). Sert aux raccourcis clavier et à leurs
 * libellés : sur Mac « ⌘K », ailleurs « Ctrl+K ». Les iPad avec clavier comptent comme Mac.
 */
export function isMacLike(nav: Pick<Navigator, "platform" | "userAgent"> | undefined = typeof navigator === "undefined" ? undefined : navigator): boolean {
  if (!nav) return false;
  const uaData = (nav as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  const p = uaData?.platform || nav.platform || "";
  return /mac|iphone|ipad|ipod/i.test(p) || (!p && /mac os x|iphone|ipad/i.test(nav.userAgent));
}

/** La touche de commande appuyée (⌘ sur Mac, Ctrl ailleurs), jamais les deux à la fois. */
export function isModKey(e: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey">, mac = isMacLike()): boolean {
  return !e.altKey && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);
}

/** Libellé d'un raccourci : `["mod", "K"]` → « ⌘K » (Mac) ou « Ctrl+K ». */
export function shortcutLabel(keys: readonly string[], mac = isMacLike()): string {
  const name = (k: string) => (k === "mod" ? (mac ? "⌘" : "Ctrl") : k === "shift" ? (mac ? "⇧" : "Maj") : k === "alt" ? (mac ? "⌥" : "Alt") : k === "enter" ? (mac ? "↩" : "Entrée") : k);
  return keys.map(name).join(mac ? "" : "+");
}

/** La frappe a lieu dans un champ de saisie : les raccourcis d'une seule touche (« / », « ? », « g ») s'effacent. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  return Boolean(el.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='textbox']"));
}
