import { VINTED_BRANDS } from "./vinted-catalog";

const foldText = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * Visibilité d'une annonce sur Vinted : contrôle construit sur les règles PUBLIÉES par Vinted (relevées le 23/12/2026), jamais
 * sur des suppositions. Vinted ne publie aucune pondération : ce n'est pas une note de Vinted, ni une promesse de place.
 * - Titre et description : https://www.vinted.fr/help/49-comment-decrire-un-article
 * - Annonces masquées : https://www.vinted.fr/help/62
 * - Classement : https://www.vinted.fr/help/16/409-les-recommandations-de-contenu-sur-vinted
 */
export interface VisibilityInput {
  title: string;
  description: string;
  brand: string | null;
  size: string | null;
  colors: string[];
  material: string | null;
  hashtags: string[];
  photoCount: number;
}
export interface VisibilityCheck {
  id: "title_brand" | "title_color" | "title_size" | "title_words" | "title_length" | "details" | "measures" | "photos" | "fields" | "other_brands" | "hashtags";
  ok: boolean;
  /** « blocking » : Vinted peut masquer l'annonce ; « tip » : conseil. */
  level: "blocking" | "tip";
  /** Ce qui va, ou ce qu'il faut faire. */
  text: string;
}

/** Vinted : « hashtags sans rapport ou excessifs » = annonce masquée. Trois suffisent. */
export const HASHTAGS_MAX = 3;
/** Mots que Vinted déconseille dans un titre (ils ne décrivent rien). */
const EMPTY_WORDS = /\b(tres|trop|super|joli|jolie|jolis|jolies|beau|belle|beaux|belles|magnifique|sublime|superbe|genial|top|incroyable|parfait|parfaite)\b/;
/** Marques qui sont aussi des mots courants : jamais signalées. */
const COMMON_WORDS = new Set(["esprit", "only", "pieces", "diesel", "guess", "mango", "morgan", "replay", "camper"]);
const words = (s: string) => ` ${foldText(s).replace(/[^a-z0-9&]+/g, " ").trim()} `;
const has = (text: string, part: string) => { const p = words(part).trim(); return p.length > 0 && words(text).includes(` ${p} `); };

/** Autres marques que celle de l'annonce, citées dans un texte (motif de masquage chez Vinted). */
export function otherBrands(text: string, brand: string | null): string[] {
  const own = brand ? words(brand).trim() : "";
  return VINTED_BRANDS.filter((b) => { const w = words(b).trim(); return w.length >= 4 && !COMMON_WORDS.has(w) && w !== own && !own.includes(w) && !(own && w.includes(own)) && has(text, b); });
}

/** Hashtags gardés : liés à l'article (marque, mot du titre, couleur, matière), sans doublon, trois au plus. */
export function relevantHashtags(tags: readonly string[], item: Pick<VisibilityInput, "title" | "brand" | "colors" | "material">): string[] {
  const squash = (s: string) => foldText(s).replace(/[^a-z0-9]/g, "");
  const about = words([item.title, item.brand ?? "", ...item.colors, item.material ?? ""].join(" ")).trim().split(" ").filter((w) => w.length >= 3);
  const brand = squash(item.brand ?? "");
  const kept = new Map<string, string>();
  for (const t of tags) {
    const k = squash(t);
    if (k.length < 3 || kept.has(k)) continue;
    if ((brand && k.includes(brand)) || about.some((w) => k.includes(squash(w)))) kept.set(k, `#${t.replace(/^#+/, "").replace(/\s+/g, "")}`);
  }
  return [...kept.values()].slice(0, HASHTAGS_MAX);
}

export function listingVisibility(l: VisibilityInput): { checks: VisibilityCheck[]; done: number; total: number; blocking: VisibilityCheck[] } {
  const checks: VisibilityCheck[] = [];
  const add = (id: VisibilityCheck["id"], ok: boolean, good: string, todo: string, level: VisibilityCheck["level"] = "tip") => checks.push({ id, ok, level, text: ok ? good : todo });
  if (l.brand) add("title_brand", has(l.title, l.brand), "La marque est dans le titre.", `Ajoutez la marque « ${l.brand} » dans le titre.`);
  add("title_color", l.colors.length > 0 && l.colors.some((c) => foldText(c).split(/\s+/).some((w) => w.length >= 3 && has(l.title, w))), "La couleur est dans le titre.", "Ajoutez la couleur dans le titre.");
  if (l.size) add("title_size", has(l.title, l.size), "La taille est dans le titre.", `Ajoutez la taille « ${l.size} » dans le titre.`);
  const vague = EMPTY_WORDS.exec(words(l.title))?.[1];
  add("title_words", !vague, "Le titre décrit l'article, sans mot vague.", `Retirez « ${vague} » du titre : Vinted le déconseille, personne ne le cherche.`);
  add("title_length", l.title.trim().length >= 20, "Le titre est assez précis.", "Précisez le titre : type de pièce, coupe ou modèle.");
  add("fields", Boolean(l.brand && l.size && l.colors.length > 0 && l.material), "Marque, taille, couleur et matière sont remplies : l'annonce sort dans les filtres.", "Remplissez marque, taille, couleur et matière : les acheteurs filtrent dessus.");
  add("details", l.description.trim().length >= 150, "La description est détaillée.", "Détaillez la description : coupe, état précis, défauts, étiquette absente ou retouche.");
  add("measures", /\d\s?cm\b/i.test(l.description), "Les mesures sont dans la description.", "Ajoutez les mesures à plat (Studio les lit sur une photo avec un mètre ruban).");
  add("photos", l.photoCount >= 4, "Il y a assez de photos.", "Ajoutez des photos : face, dos, étiquette, détail ou défaut (20 au plus chez Vinted).");
  const foreign = otherBrands(`${l.title} ${l.description} ${l.hashtags.join(" ").replace(/#/g, " ")}`, l.brand);
  add("other_brands", foreign.length === 0, "Aucune autre marque n'est citée.", `Retirez ${foreign.map((b) => `« ${b} »`).join(", ")} : Vinted masque les annonces qui citent une autre marque.`, "blocking");
  const tags = l.hashtags.length + (l.description.match(/#[\p{L}\d]+/gu)?.length ?? 0);
  add("hashtags", tags <= HASHTAGS_MAX, "Pas trop de hashtags.", `Gardez ${HASHTAGS_MAX} hashtags au plus : Vinted masque les annonces qui en abusent.`, "blocking");
  return { checks, done: checks.filter((c) => c.ok).length, total: checks.length, blocking: checks.filter((c) => !c.ok && c.level === "blocking") };
}
