import { formatCents } from "@selio/ui";

/**
 * Avis sur le prix de vente du vendeur, comparé à la FOURCHETTE de marché calculée par Selio (ventes
 * comparables et modèle de prix : prix « vente rapide » → prix « maximum ») :
 * - dans la fourchette → « in » : l'annonce peut partir telle quelle ;
 * - au-dessus → « high » (prix trop haut : vente lente) ; en dessous → « low » (prix trop bas : argent perdu).
 */
export type PriceVerdict = { tone: "in" | "high" | "low"; title: string; text: string; lowCents: number; highCents: number };

export function priceVerdict(chosenCents: number | null, lowCents: number | null, highCents: number | null): PriceVerdict | null {
  if (!chosenCents || !lowCents || !highCents || lowCents <= 0 || highCents < lowCents) return null;
  const range = `${formatCents(lowCents)} – ${formatCents(highCents)}`;
  if (chosenCents > highCents) return { tone: "high", title: "Prix trop haut", text: `Les articles comparables partent entre ${range}. À ce prix, la vente risque d'être lente.`, lowCents, highCents };
  if (chosenCents < lowCents) return { tone: "low", title: "Prix trop bas", text: `Les articles comparables partent entre ${range}. Vous pourriez vendre plus cher.`, lowCents, highCents };
  return { tone: "in", title: "Prix dans le marché : vous pouvez publier", text: `Fourchette du marché : ${range}.`, lowCents, highCents };
}

/** Prix retenu par le mode rapide : celui du vendeur s'il est dans la fourchette, sinon le prix conseillé (et l'annonce n'est pas publiée). */
export function quickPrice(chosenCents: number | null, suggestedCents: number | null, lowCents: number | null, highCents: number | null): { priceCents: number | null; publish: boolean; reason: string | null } {
  if (!chosenCents) return { priceCents: suggestedCents, publish: true, reason: null };
  const v = priceVerdict(chosenCents, lowCents, highCents);
  if (!v || v.tone === "in") return { priceCents: chosenCents, publish: true, reason: null };
  return { priceCents: chosenCents, publish: false, reason: `${v.title} (${formatCents(v.lowCents)} – ${formatCents(v.highCents)}) : gardé en stock, à revoir` };
}
