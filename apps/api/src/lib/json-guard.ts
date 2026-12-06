/**
 * Garde des corps JSON, AVANT toute validation par schéma.
 *
 * Pourquoi : la validation de zod parcourt TOUS les éléments d'une liste et garde un « problème » par élément
 * refusé, même quand la liste dépasse sa taille maximale (avis GHSA-mrhx-c7xc-m3w5, corrigé seulement dans
 * zod 4.6.6). Mesuré ici : une seule requête de 2 Mo (la limite de l'API) contenant un million de petits
 * éléments fait grimper la mémoire d'environ 270 Mo pendant une seconde. Quelques requêtes en parallèle
 * suffiraient à faire tomber l'API.
 *
 * La garde refuse, en un seul parcours sans récursion, un corps qui contient une liste trop longue, trop de
 * valeurs au total ou une imbrication trop profonde. Les bornes sont larges : la plus grande liste légitime de
 * Selio compte 2 000 éléments (cookies d'une session Cloud, lignes de filtres importées).
 */
export const JSON_GUARD_LIMITS = Object.freeze({
  /** Éléments d'une même liste. */
  maxArrayLength: 5_000,
  /** Valeurs au total (objets, listes, textes, nombres…). */
  maxNodes: 50_000,
  /** Profondeur d'imbrication. */
  maxDepth: 40,
});

export type JsonGuardVerdict = { ok: true } | { ok: false; reason: "array_too_long" | "too_many_values" | "too_deep" };

/**
 * Valeur issue d'un JSON : liste ou objet « simple ». Tout le reste (Buffer d'une photo envoyée, texte d'un CSV…) est
 * une feuille : jamais parcouru octet par octet.
 */
export function isJsonContainer(v: unknown): v is unknown[] | Record<string, unknown> {
  if (v === null || typeof v !== "object") return false;
  if (Array.isArray(v)) return true;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export function checkJsonShape(value: unknown, limits = JSON_GUARD_LIMITS): JsonGuardVerdict {
  const stack: { v: unknown; depth: number }[] = [{ v: value, depth: 0 }];
  let nodes = 0;
  while (stack.length > 0) {
    const { v, depth } = stack.pop()!;
    nodes++;
    if (nodes > limits.maxNodes) return { ok: false, reason: "too_many_values" };
    if (!isJsonContainer(v)) continue;
    if (depth >= limits.maxDepth) return { ok: false, reason: "too_deep" };
    if (Array.isArray(v)) {
      if (v.length > limits.maxArrayLength) return { ok: false, reason: "array_too_long" };
      // Contrôle avant d'empiler : jamais plus de valeurs en attente que la borne totale.
      if (nodes + stack.length + v.length > limits.maxNodes) return { ok: false, reason: "too_many_values" };
      for (const x of v) stack.push({ v: x, depth: depth + 1 });
    } else {
      const values = Object.values(v as Record<string, unknown>);
      if (nodes + stack.length + values.length > limits.maxNodes) return { ok: false, reason: "too_many_values" };
      for (const x of values) stack.push({ v: x, depth: depth + 1 });
    }
  }
  return { ok: true };
}

export const JSON_GUARD_MESSAGES: Record<Exclude<JsonGuardVerdict, { ok: true }>["reason"], string> = {
  array_too_long: "Envoi refusé : une liste contient trop d'éléments. Découpez l'envoi en plusieurs fois.",
  too_many_values: "Envoi refusé : trop de valeurs dans une seule requête. Découpez l'envoi en plusieurs fois.",
  too_deep: "Envoi refusé : données trop imbriquées.",
};
