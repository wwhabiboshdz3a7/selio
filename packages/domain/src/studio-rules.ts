import { STUDIO_MAX_PHOTOS, type PhotoRole, type StudioPhotoRule } from "@selio/contracts";
import { articleTypeOf } from "./stock-autopilot";

/** Ordre des photos d'une annonce sans règle : face, dos, détails, défauts, étiquette, mètre ruban. */
export const LISTING_PHOTO_ORDER: readonly PhotoRole[] = ["front", "back", "detail", "defect", "label", "tape", "other"];

/** Règle de classement qui s'applique à une annonce (d'après son titre et sa catégorie), ou null. */
export function photoRuleFor(rules: readonly StudioPhotoRule[], listing: { title: string; category?: string | null }): StudioPhotoRule | null {
  const type = articleTypeOf({ title: listing.title, category: (listing.category ?? null) as never });
  return rules.find((r) => r.type === type) ?? null;
}

/**
 * Ordre des photos d'une annonce selon la règle de son type : la photo du rôle de couverture choisi passe en tête
 * (face, dos ou détail), le reste suit l'ordre habituel. Sans photo de ce rôle, l'ordre habituel est gardé.
 */
export function orderPhotosByRule(photoIds: readonly string[], roleOf: (id: string) => PhotoRole | undefined, rule: StudioPhotoRule | null): string[] {
  const rank = (id: string) => {
    const role = roleOf(id) ?? "other";
    if (rule && role === rule.coverRole) return -1;
    return LISTING_PHOTO_ORDER.indexOf(role);
  };
  return [...photoIds].sort((a, b) => rank(a) - rank(b) || photoIds.indexOf(a) - photoIds.indexOf(b));
}

/** Nombre maximal de photos d'un grand lot (retour d'Ibrahim : « 400 photos dans un fichier »). */
export const STUDIO_LOT_MAX_PHOTOS = 400;

/**
 * Prochaine part d'un grand lot : les photos reportées (dernier article de la part précédente, peut-être incomplet)
 * puis les suivantes, `STUDIO_MAX_PHOTOS` au plus. `last` : plus aucune photo après cette part.
 */
export function nextLotChunk(remaining: readonly string[], carried: readonly string[], max = STUDIO_MAX_PHOTOS): { ids: string[]; rest: string[]; last: boolean } {
  const room = Math.max(0, max - carried.length);
  const ids = [...carried, ...remaining.slice(0, room)];
  const rest = remaining.slice(room);
  return { ids, rest, last: rest.length === 0 };
}

/**
 * Articles d'une part à traiter tout de suite, et photos à reporter : tant que d'autres photos suivent, le DERNIER
 * article peut continuer sur la part suivante ; il est reporté, sauf s'il remplit déjà toute une part (il est alors
 * traité tel quel, une annonce ne pouvant pas dépasser `STUDIO_MAX_PHOTOS` photos).
 */
export function splitLotArticles<A extends { photoIds: string[] }>(articles: readonly A[], last: boolean, max = STUDIO_MAX_PHOTOS): { now: A[]; carry: string[] } {
  if (last || articles.length === 0) return { now: [...articles], carry: [] };
  const tail = articles[articles.length - 1]!;
  if (articles.length === 1 && tail.photoIds.length >= max) return { now: [...articles], carry: [] };
  if (tail.photoIds.length >= max) return { now: [...articles], carry: [] };
  return { now: articles.slice(0, -1), carry: [...tail.photoIds] };
}
