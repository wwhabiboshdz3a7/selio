/**
 * Événement « comme une saisie » créé dans la fenêtre de l'élément visé (sa propre classe Event), jamais dans une
 * autre : un événement d'une autre fenêtre est refusé par le DOM (happy-dom 21 le vérifie comme les navigateurs).
 */
export function fire(target: Element, type: "input" | "change"): void {
  const EventOfPage = target.ownerDocument?.defaultView?.Event ?? Event;
  target.dispatchEvent(new EventOfPage(type, { bubbles: true }));
}
