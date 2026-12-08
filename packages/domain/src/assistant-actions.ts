import type { GarmentKind, ItemCategory } from "@selio/contracts";
import { GARMENT_KINDS, ITEM_CATEGORIES } from "@selio/contracts";

/**
 * Actions directes de l'assistant (et de la palette ⌘K / Ctrl+K) : une phrase comme « je veux vendre ma veste
 * Levi's taille M » ouvre Selio Studio avec la marque, la taille et le type déjà remplis ; « trouve-moi des Levi's
 * 501 à moins de 25 € » ouvre une nouvelle recherche de Selio Bot pré-remplie. Analyse déterministe, sans IA :
 * instantanée, identique en démonstration et en mode connecté, et jamais d'action sur Vinted (l'assistant ouvre la
 * page ; c'est toujours le vendeur qui valide). Une QUESTION (« comment vendre… ? ») reste une question : l'aide y
 * répond, rien ne s'ouvre seul.
 */

export type AssistantActionKind = "sell" | "find" | "messages" | "ship" | "republish" | "figures" | "pause";
export type FiguresPeriod = "7d" | "30d" | "month" | "last_month" | "ytd";

export interface AssistantAction {
  kind: AssistantActionKind;
  /** Page à ouvrir, paramètres de pré-remplissage compris. */
  path: string;
  /** Nom de la destination (lien sous la réponse). */
  label: string;
  /** Ce que répond l'assistant. */
  say: string;
  /** Ce qui a été compris et pré-rempli (pastilles sous la réponse). */
  filled: { label: string; value: string }[];
  /** Vrai : la page s'ouvre tout de suite. Faux : réponse sur place (chiffres) ou bouton à confirmer (pause). */
  go: boolean;
  /** Réponse chiffrée à calculer sur cette période. */
  figures?: FiguresPeriod;
}

// ------------------------------------------------------------------ texte

/** Minuscules, sans accents, apostrophes droites ; garde chiffres, €, « / » et « . », « , » des prix. */
function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Mots seuls (lettres et chiffres), pour comparer les expressions. */
function words(text: string): string {
  return ` ${fold(text).replace(/€/g, " € ").replace(/[^a-z0-9€]+/g, " ").replace(/\s+/g, " ").trim()} `;
}

const has = (w: string, phrase: string) => w.includes(` ${phrase} `);
const hasAny = (w: string, phrases: readonly string[]) => phrases.some((p) => has(w, p));

/** Une question (« comment… », « pourquoi… », « … ? » sans verbe d'action) : l'aide répond, rien ne s'ouvre. */
const QUESTION_START = /^(comment|pourquoi|est ce que|est ce qu|quand|ou |qu est ce|quel|quelle|quels|quelles|c est quoi|que |a quoi|faut il|peut on|puis je|dois je|selio peut|est il|est elle)\b/;

// ------------------------------------------------------------------ marques

/** Marques courantes sur Vinted (nom affiché). Les mots trop courants en français (Champion, Suprême…) sont écartés. */
const BRANDS = [
  "Levi's", "Nike", "Adidas", "Zara", "H&M", "Mango", "Uniqlo", "Ralph Lauren", "Lacoste", "Tommy Hilfiger", "Tommy Jeans",
  "The North Face", "Carhartt", "Stone Island", "Moncler", "Patagonia", "Arc'teryx", "Columbia", "Napapijri", "Timberland",
  "Dr. Martens", "Converse", "Vans", "New Balance", "Asics", "Puma", "Reebok", "Jordan", "Salomon", "Veja", "Birkenstock",
  "UGG", "Sandro", "Maje", "Ba&sh", "Sézane", "Kookaï", "Promod", "Pimkie", "Bershka", "Pull&Bear", "Stradivarius",
  "Massimo Dutti", "& Other Stories", "Weekday", "Monki", "Shein", "Primark", "Kiabi", "Jules", "Celio", "Petit Bateau",
  "Jacadi", "Cyrillus", "Okaïdi", "Vertbaudet", "Catimini", "Bonpoint", "Longchamp", "Michael Kors", "Calvin Klein",
  "Hugo Boss", "Diesel", "Lee", "Wrangler", "G-Star", "Superdry", "Fred Perry", "Burberry", "Gucci", "Louis Vuitton",
  "Chanel", "Dior", "Prada", "Balenciaga", "Yves Saint Laurent", "Hermès", "Kenzo", "A.P.C.", "Ami Paris",
  "Des Petits Hauts", "Comptoir des Cotonniers", "Gérard Darel", "The Kooples", "Zadig & Voltaire", "IKKS", "Bonobo",
  "Desigual", "Jack & Jones", "Vero Moda", "Fila", "Kappa", "Le Coq Sportif", "Ellesse", "Dickies", "Obey", "Stüssy",
  "Lululemon", "Decathlon", "Quechua", "Guess", "Sergio Tacchini", "Schott", "Aigle", "Armor Lux", "Saint James",
] as const;

const BRAND_ALIASES: Record<string, string> = {
  levis: "Levi's", "levi s": "Levi's", levi: "Levi's", "north face": "The North Face", tnf: "The North Face",
  ysl: "Yves Saint Laurent", "saint laurent": "Yves Saint Laurent", lv: "Louis Vuitton", hm: "H&M", "h m": "H&M",
  "h et m": "H&M", "doc martens": "Dr. Martens", "dr martens": "Dr. Martens", docs: "Dr. Martens", "ba sh": "Ba&sh",
  bash: "Ba&sh", "pull and bear": "Pull&Bear", "pull bear": "Pull&Bear", "zadig et voltaire": "Zadig & Voltaire",
  "zadig voltaire": "Zadig & Voltaire", "jack and jones": "Jack & Jones", "jack jones": "Jack & Jones", "other stories": "& Other Stories",
  "tommy": "Tommy Hilfiger", "ralph": "Ralph Lauren", "polo ralph lauren": "Ralph Lauren", "nb": "New Balance", "arcteryx": "Arc'teryx",
  "arc teryx": "Arc'teryx", "stussy": "Stüssy", "apc": "A.P.C.", "a p c": "A.P.C.", "gstar": "G-Star", "g star": "G-Star",
  "carhartt wip": "Carhartt", "lcs": "Le Coq Sportif", "petit bateau": "Petit Bateau",
};

const BRAND_KEYS: { key: string; brand: string }[] = [
  ...BRANDS.map((b) => ({ key: words(b).trim(), brand: b as string })),
  ...Object.entries(BRAND_ALIASES).map(([key, brand]) => ({ key, brand })),
].sort((a, b) => b.key.length - a.key.length);

function findBrand(w: string): { brand: string; key: string } | null {
  for (const k of BRAND_KEYS) if (k.key && has(w, k.key)) return k;
  return null;
}

// ------------------------------------------------------------------ types d'article

/** Mot dit par le vendeur → type d'article de Studio (et catégorie de recherche quand elle s'en déduit). */
const GARMENT_WORDS: { words: string[]; kind: GarmentKind; category?: ItemCategory }[] = [
  { kind: "outerwear", words: ["veste", "vestes", "blouson", "blousons", "manteau", "manteaux", "doudoune", "doudounes", "parka", "parkas", "trench", "perfecto", "bomber", "coupe vent", "polaire"] },
  { kind: "dress", words: ["robe", "robes", "combinaison", "combinaisons", "combi"] },
  { kind: "bottom", words: ["jean", "jeans", "pantalon", "pantalons", "short", "shorts", "jupe", "jupes", "legging", "leggings", "jogging", "joggings", "salopette"] },
  { kind: "shoes", category: "shoes", words: ["chaussures", "chaussure", "baskets", "basket", "sneakers", "sneaker", "bottes", "bottines", "escarpins", "sandales", "mocassins", "derbies", "boots", "tennis"] },
  { kind: "bag", category: "bags", words: ["sac a dos", "sac", "sacs", "sacoche", "pochette", "cabas", "cartable", "banane"] },
  { kind: "accessory", category: "accessories", words: ["ceinture", "echarpe", "bonnet", "casquette", "chapeau", "foulard", "montre", "bijou", "bijoux", "collier", "bracelet", "lunettes", "gants", "portefeuille"] },
  { kind: "top", words: ["t shirt", "tshirt", "tee shirt", "chemise", "chemises", "chemisier", "pull", "pulls", "sweat", "sweats", "sweatshirt", "hoodie", "gilet", "cardigan", "top", "debardeur", "polo", "polos", "blouse", "maillot", "crop top"] },
];

function findGarment(w: string): { word: string; kind: GarmentKind; category?: ItemCategory } | null {
  let best: { word: string; kind: GarmentKind; category?: ItemCategory } | null = null;
  for (const g of GARMENT_WORDS) for (const word of g.words) if (has(w, word) && (!best || word.length > best.word.length)) best = { word, kind: g.kind, category: g.category };
  return best;
}

const GENDER: { words: string[]; category: ItemCategory; label: string }[] = [
  { words: ["femme", "femmes", "fille", "filles"], category: "women", label: "Femme" },
  { words: ["homme", "hommes", "garcon", "garcons", "mec"], category: "men", label: "Homme" },
  { words: ["enfant", "enfants", "bebe", "bebes", "kids"], category: "kids", label: "Enfant" },
];

// ------------------------------------------------------------------ taille, prix, état

function findSize(text: string): { value: string; raw: string[]; match: string } | null {
  const f = fold(text);
  let m = /\btaille\s+(\d{1,2})\s*ans\b/.exec(f);
  if (m) return { value: `${m[1]} ans`, raw: [m[1]!, "ans"], match: m[0] };
  m = /\bw\s?(\d{2})(?:\s*\/?\s*l\s?(\d{2}))?\b/.exec(f);
  if (m) return { value: m[2] ? `W${m[1]} L${m[2]}` : `W${m[1]}`, raw: [`w${m[1]}`, ...(m[2] ? [`l${m[2]}`] : []), m[1]!, ...(m[2] ? [m[2]] : [])], match: m[0] };
  m = /\b(?:taille|pointure|t)\s*(\d{2}(?:[.,]5)?|xxs|xs|s|m|l|xl|xxl|xxxl|unique)\b/.exec(f);
  if (m) return { value: /\d/.test(m[1]!) ? m[1]!.replace(".", ",") : m[1] === "unique" ? "Taille unique" : m[1]!.toUpperCase(), raw: [m[1]!, ...m[1]!.split(/[.,]/)], match: m[0] };
  m = /\ben\s+(xxs|xs|xl|xxl|xxxl|s|m|l)\b(?!\s*'|\s+(?:ligne|lot|vente|bon|tres|parfait))/.exec(f);
  if (m) return { value: m[1]!.toUpperCase(), raw: [m[1]!], match: m[0] };
  m = /\b(xxs|xs|xl|xxl|xxxl)\b/.exec(f);
  if (m) return { value: m[1]!.toUpperCase(), raw: [m[1]!], match: m[0] };
  return null;
}

const NUMBER = String.raw`(\d{1,5}(?:[.,]\d{1,2})?)`;
const EURO = String.raw`\s*(?:€|e\b|eur\b|euros?\b|balles\b)`;

/** Montant en centimes (« 25 », « 12,50 »). */
const cents = (s: string) => Math.round(Number(s.replace(",", ".")) * 100);

function findMaxPrice(text: string): { cents: number; raw: string; match: string } | null {
  const f = fold(text);
  let m = new RegExp(String.raw`\b(?:moins de|a moins de|max(?:imum)?|jusqu'?\s?a|pas plus de|sous|budget(?: de)?|<=?|≤)\s*${NUMBER}(?:${EURO})?`).exec(f);
  if (m) return { cents: cents(m[1]!), raw: m[1]!, match: m[0] };
  m = new RegExp(String.raw`${NUMBER}${EURO}\s*(?:max(?:imum)?|au plus|grand max)\b`).exec(f);
  if (m) return { cents: cents(m[1]!), raw: m[1]!, match: m[0] };
  m = new RegExp(String.raw`\b(?:a|pour)\s+${NUMBER}${EURO}`).exec(f);
  if (m) return { cents: cents(m[1]!), raw: m[1]!, match: m[0] };
  return null;
}

function findPurchasePrice(text: string): { cents: number; raw: string; match: string } | null {
  const f = fold(text);
  const m = new RegExp(String.raw`\b(?:achete|achetee|achetes|paye|payee|payes|eu|eue|chope|chopee|trouve|trouvee)\s+(?:a\s+|pour\s+|en\s+)?${NUMBER}${EURO}`).exec(f)
    ?? new RegExp(String.raw`\bprix d'?\s?achat\s*(?::|de)?\s*${NUMBER}(?:${EURO})?`).exec(f);
  return m ? { cents: cents(m[1]!), raw: m[1]!, match: m[0] } : null;
}

/** Prix de vente souhaité, une fois le prix d'achat retiré de la phrase (« achetée 10 €, à vendre 30 € »). */
function findSalePrice(text: string, purchase: { match: string } | null): { cents: number; raw: string } | null {
  const f = purchase ? fold(text).replace(purchase.match, " ") : fold(text);
  const m = new RegExp(String.raw`\b(?:vendre|vends|vendue?s?|mettre|mets|prix(?: de vente)?|a|pour)\s+(?:a\s+|pour\s+|:\s*)?${NUMBER}${EURO}`).exec(f);
  return m ? { cents: cents(m[1]!), raw: m[1]! } : null;
}

const CONDITIONS: { words: string[]; label: string }[] = [
  { words: ["neuf avec etiquette", "neuve avec etiquette", "neuf avec etiquettes", "jamais porte", "jamais portee", "etiquette encore"], label: "neuf avec étiquette" },
  { words: ["neuf sans etiquette", "neuve sans etiquette", "comme neuf", "comme neuve"], label: "neuf sans étiquette" },
  { words: ["tres bon etat", "parfait etat", "excellent etat"], label: "très bon état" },
  { words: ["bon etat"], label: "bon état" },
  { words: ["etat correct", "satisfaisant", "un peu use", "un peu usee", "quelques defauts", "petit defaut", "petits defauts"], label: "satisfaisant" },
];

function findCondition(w: string): string | null {
  for (const c of CONDITIONS) if (hasAny(w, c.words)) return c.label;
  return null;
}

// ------------------------------------------------------------------ pré-remplissage (adresses)

export interface StudioPrefill { brand?: string; size?: string; kind?: GarmentKind; notes?: string; purchasePriceCents?: number; salePriceCents?: number }
export interface RadarPrefill { name?: string; brand?: string; category?: ItemCategory; keywords?: string[]; sizes?: string[]; maxPriceCents?: number }

const clip = (s: string | null, max: number) => {
  // Caractères de contrôle remplacés par une espace (jamais dans un champ pré-rempli).
  const t = Array.from(s ?? "", (ch) => { const c = ch.charCodeAt(0); return c < 32 || c === 127 ? " " : ch; }).join("").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : undefined;
};
const centsParam = (s: string | null) => {
  if (!s || !/^\d{1,7}$/.test(s)) return undefined;
  const n = Number(s);
  return n > 0 && n <= 10_000_000 ? n : undefined;
};

export function studioPrefillPath(p: StudioPrefill): string {
  const q = new URLSearchParams();
  if (p.brand) q.set("marque", p.brand);
  if (p.size) q.set("taille", p.size);
  if (p.kind) q.set("type", p.kind);
  if (p.notes) q.set("notes", p.notes);
  if (p.purchasePriceCents) q.set("achat", String(p.purchasePriceCents));
  if (p.salePriceCents) q.set("prix", String(p.salePriceCents));
  const s = q.toString();
  return s ? `/studio?${s}` : "/studio";
}

/** Lecture sûre de l'adresse de Studio (longueurs bornées, type connu, montants entiers) ; null sans rien à remplir. */
export function studioPrefillFromParams(params: URLSearchParams): StudioPrefill | null {
  const kind = params.get("type");
  const p: StudioPrefill = {
    brand: clip(params.get("marque"), 80),
    size: clip(params.get("taille"), 40),
    kind: kind && (GARMENT_KINDS as readonly string[]).includes(kind) ? (kind as GarmentKind) : undefined,
    notes: clip(params.get("notes"), 500),
    purchasePriceCents: centsParam(params.get("achat")),
    salePriceCents: centsParam(params.get("prix")),
  };
  return Object.values(p).some((v) => v !== undefined) ? p : null;
}

export const STUDIO_PREFILL_KEYS = ["marque", "taille", "type", "notes", "achat", "prix"] as const;

export function radarPrefillPath(p: RadarPrefill): string {
  const q = new URLSearchParams({ nouvelle: "1" });
  if (p.name) q.set("nom", p.name);
  if (p.brand) q.set("brand", p.brand);
  if (p.category) q.set("category", p.category);
  if (p.keywords?.length) q.set("mots", p.keywords.join(","));
  if (p.sizes?.length) q.set("tailles", p.sizes.join(","));
  if (p.maxPriceCents) q.set("max", String(p.maxPriceCents));
  return `/app/radar?${q.toString()}`;
}

export function radarPrefillFromParams(params: URLSearchParams): RadarPrefill | null {
  if (params.get("nouvelle") !== "1") return null;
  const category = params.get("category");
  const list = (s: string | null, max: number, each: number) => (s ?? "").split(",").map((x) => clip(x, each)).filter((x): x is string => Boolean(x)).slice(0, max);
  const keywords = list(params.get("mots"), 10, 60);
  const sizes = list(params.get("tailles"), 20, 40);
  return {
    name: clip(params.get("nom"), 120),
    brand: clip(params.get("brand"), 80),
    category: category && (ITEM_CATEGORIES as readonly string[]).includes(category) ? (category as ItemCategory) : undefined,
    keywords: keywords.length ? keywords : undefined,
    sizes: sizes.length ? sizes : undefined,
    maxPriceCents: centsParam(params.get("max")),
  };
}

export const RADAR_PREFILL_KEYS = ["nouvelle", "nom", "brand", "category", "mots", "tailles", "max"] as const;

// ------------------------------------------------------------------ analyse

const euros = (c: number) => `${(c / 100).toFixed(c % 100 ? 2 : 0).replace(".", ",")} €`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const SELL_TRIGGERS = ["mettre en vente", "mets en vente", "met en vente", "creer une annonce", "cree une annonce", "faire une annonce", "fais une annonce", "nouvelle annonce", "publier une annonce", "poster une annonce", "rediger une annonce", "redige une annonce", "generer une annonce", "genere une annonce"];
const SELL_VERB = /\b(?:vendre|vends|revendre|revends|je vend)\b(?!\s+(?:plus|mieux|vite|rapidement|davantage|cher|beaucoup))/;
const FIND_TRIGGERS = ["je cherche", "cherche moi", "cherche des", "cherche un", "cherche une", "trouve moi", "trouves moi", "trouve des", "trouve un", "trouve une", "trouver des", "trouver un", "trouver une", "je veux acheter", "j aimerais acheter", "je voudrais acheter", "acheter des", "acheter un", "acheter une", "surveille", "alerte moi", "previens moi", "chope moi", "deniche moi", "deniche des"];
const FIND_NOT = ["je cherche a", "je cherche comment", "je cherche ou", "je cherche une fonction", "je cherche le menu", "je cherche la page", "je cherche un moyen", "trouver comment"];
const MESSAGES_TRIGGERS = ["repondre a mes messages", "repondre aux messages", "repondre a mes acheteurs", "repondre aux acheteurs", "lire mes messages", "mes messages", "messages non lus", "nouveaux messages", "ouvre la messagerie", "ouvrir la messagerie", "ouvre mes messages", "voir mes messages"];
const SHIP_TRIGGERS = ["colis a envoyer", "envoyer mes colis", "envoyer les colis", "commandes a envoyer", "commandes a expedier", "a expedier", "expedier mes", "preparer mes colis", "ventes a envoyer", "mes colis", "bordereaux a imprimer", "imprimer mes bordereaux"];
const REPUBLISH_TRIGGERS = ["republier mes", "republie mes", "republier les", "republie les", "remonter mes annonces", "remonte mes annonces", "booster mes annonces", "booste mes annonces", "relancer mes annonces", "remettre en tete", "remets en tete", "remonter mes articles", "booster mes articles"];
const PAUSE_TRIGGERS = ["mets tout en pause", "met tout en pause", "mettre tout en pause", "tout mettre en pause", "pause les bots", "pause le bot", "arrete tout", "arrete le bot", "arrete les bots", "arrete les automatisations", "stoppe tout", "stop tout", "stoppe le bot", "coupe tout", "coupe le bot", "coupe les bots", "desactive tout", "desactive le bot", "desactive les bots"];
const FIGURES_RE = /\b(?:combien (?:j ai|ai je|on a|j ai deja|avons nous|ca m a) (?:vendu|gagne|fait|encaisse|rapporte)|combien de ventes|mon chiffre d affaires|mon ca\b|mes ventes|mon benefice|mes benefices|ma marge|mes gains|bilan (?:du mois|de la semaine|de l annee|du mois dernier)|ou j en suis|ca rapporte combien)/;

/** Tokens à ne pas reprendre comme mots-clés d'une recherche. */
const FIND_STOP = new Set(("je j me m moi te toi cherche cherches chercher trouve trouves trouver des de du d la le les l un une pour a au aux en et avec sur vinted acheter achete veux voudrais aimerais " +
  "bonne bonnes affaire affaires taille pointure moins maximum euros euro eur e balles prix pas plus cher jusqu qu sous budget mon ma mes surveille surveiller alerte previens " +
  "il elle s stp svp plait bot selio recherche nouvelle creer cree lance lancer chope deniche bon bons tres etat neuf neuve etiquette au plus grand qui pas cher pour moi " +
  "femme femmes fille filles homme hommes garcon garcons mec enfant enfants bebe bebes kids ans unique w l t xs xxs s m xl xxl xxxl").split(" "));

export function parseAssistantAction(input: string): AssistantAction | null {
  const text = input.slice(0, 400);
  const w = words(text);
  if (w.trim().length < 3) return null;
  const question = QUESTION_START.test(w.trim());

  // Colis avant chiffres : « mes ventes à envoyer » est une liste à ouvrir, pas un bilan.
  if (!question && hasAny(w, SHIP_TRIGGERS)) {
    return { kind: "ship", path: "/app/orders?status=paid", label: "Commandes à envoyer", say: "Je vous ouvre les commandes payées, à envoyer.", filled: [{ label: "Filtre", value: "Payées, à expédier" }], go: true };
  }

  // Chiffres : « combien j'ai vendu ce mois-ci ? » (une question, mais une question de chiffres).
  if (FIGURES_RE.test(w)) {
    const period: FiguresPeriod = hasAny(w, ["mois dernier", "le mois passe"]) ? "last_month" : hasAny(w, ["semaine", "7 jours", "sept jours"]) ? "7d" : hasAny(w, ["30 jours", "trente jours"]) ? "30d" : hasAny(w, ["annee", "an", "cette annee", "depuis janvier"]) ? "ytd" : "month";
    return { kind: "figures", path: "/app/analytics", label: "Analyses", say: "Voici vos chiffres :", filled: [], go: false, figures: period };
  }
  if (question) return null;

  if (hasAny(w, PAUSE_TRIGGERS)) {
    return { kind: "pause", path: "/app/automatisation", label: "Automatisation", say: "Je peux tout mettre en pause : réponses, négociation, relances et republications s'arrêtent tout de suite, jusqu'à ce que vous les relanciez. Confirmez avec le bouton.", filled: [], go: false };
  }

  if (hasAny(w, MESSAGES_TRIGGERS)) {
    return { kind: "messages", path: "/app/messages?f=unread", label: "Messagerie", say: "Je vous ouvre la messagerie, sur les messages non lus.", filled: [{ label: "Filtre", value: "Non lus" }], go: true };
  }

  if (hasAny(w, REPUBLISH_TRIGGERS)) {
    const g = findGarment(w);
    const filled = g ? [{ label: "Type d'article", value: cap(g.word) }] : [];
    return { kind: "republish", path: "/app/gestion-stock", label: "Gestion de stock intelligente", say: g ? `Je vous ouvre la Gestion de stock intelligente : ajoutez une règle pour vos ${g.word.endsWith("s") ? g.word : `${g.word}s`} (« republier après N jours »), Selio les republie au bon moment.` : "Je vous ouvre la Gestion de stock intelligente : une règle par catégorie, et Selio republie au bon moment.", filled, go: true };
  }

  // Vendre ou chercher : ce qui vient en premier dans la phrase (« je cherche des Levi's pour les revendre » cherche).
  const sellAt = Math.min(...SELL_TRIGGERS.map((t) => w.indexOf(` ${t} `)).filter((i) => i >= 0), SELL_VERB.exec(w)?.index ?? Infinity);
  const findAt = hasAny(w, FIND_NOT) ? Infinity : Math.min(...FIND_TRIGGERS.map((t) => w.indexOf(` ${t} `)).filter((i) => i >= 0), Infinity);
  if (sellAt < Infinity && sellAt < findAt) {
    const brand = findBrand(w);
    const size = findSize(text);
    const garment = findGarment(w);
    const condition = findCondition(w);
    const purchase = findPurchasePrice(text);
    const sale = findSalePrice(text, purchase);
    const filled: AssistantAction["filled"] = [];
    if (garment) filled.push({ label: "Type", value: cap(garment.word) });
    if (brand) filled.push({ label: "Marque", value: brand.brand });
    if (size) filled.push({ label: "Taille", value: size.value });
    if (condition) filled.push({ label: "État", value: condition });
    if (purchase) filled.push({ label: "Prix d'achat", value: euros(purchase.cents) });
    if (sale) filled.push({ label: "Prix souhaité", value: euros(sale.cents) });
    // « Type de pièce » de Studio : le mot du vendeur, et l'état s'il l'a dit (le prix a son propre champ).
    const notes = [garment ? cap(garment.word) : null, condition].filter(Boolean).join(", ");
    const path = studioPrefillPath({ brand: brand?.brand, size: size?.value, kind: garment?.kind, notes: notes || undefined, purchasePriceCents: purchase?.cents, salePriceCents: sale?.cents });
    return {
      kind: "sell", path, label: "Selio Studio", filled, go: true,
      say: filled.length ? "C'est parti : je vous ouvre Selio Studio avec ce que j'ai compris. Ajoutez vos photos (face, dos, étiquette), Studio rédige l'annonce et propose un prix." : "C'est parti : je vous ouvre Selio Studio. Ajoutez vos photos (face, dos, étiquette), Studio rédige l'annonce et propose un prix.",
    };
  }

  if (findAt < Infinity) {
    const brand = findBrand(w);
    const size = findSize(text);
    const garment = findGarment(w);
    const gender = GENDER.find((g) => hasAny(w, g.words));
    const max = findMaxPrice(text);
    // Ce qui reste (modèle, type d'article), une fois retirés le prix, la taille et la marque déjà compris :
    // une seule expression de recherche, comme l'écrirait le vendeur.
    let restText = fold(text);
    for (const m of [max?.match, size?.match]) if (m) restText = restText.replace(m, " ");
    const skip = new Set<string>(brand ? brand.key.split(" ") : []);
    const rest = words(restText).trim().split(" ").filter((t) => t && t !== "€" && !FIND_STOP.has(t) && !skip.has(t));
    const phrase = [...new Set(rest)].slice(0, 4).join(" ");
    const category = gender?.category ?? garment?.category;
    const filled: AssistantAction["filled"] = [];
    if (brand) filled.push({ label: "Marque", value: brand.brand });
    if (phrase) filled.push({ label: "Mots-clés", value: phrase });
    if (size) filled.push({ label: "Taille", value: size.value });
    if (gender) filled.push({ label: "Pour", value: gender.label });
    if (max) filled.push({ label: "Prix max", value: euros(max.cents) });
    if (!brand && !phrase) {
      return { kind: "find", path: "/bot", label: "Selio Bot", say: "Je vous ouvre Selio Bot : dites-lui la marque, le modèle, la taille et votre prix maximum dans une recherche, il note chaque annonce sur 100.", filled, go: true };
    }
    const name = [brand?.brand, phrase, size?.value].filter(Boolean).join(" · ").slice(0, 120);
    // Une recherche exige un mot-clé : sans modèle précis, la marque sert de mot-clé (« des Nike à moins de 30 € »).
    const keyword = phrase || brand?.brand;
    const path = radarPrefillPath({ name, brand: brand?.brand, category, keywords: keyword ? [keyword] : undefined, sizes: size ? [size.value] : undefined, maxPriceCents: max?.cents });
    return { kind: "find", path, label: "Nouvelle recherche", filled, go: true, say: "C'est noté : je vous ouvre une nouvelle recherche de Selio Bot, déjà remplie. Vérifiez et enregistrez : il surveillera les annonces et notera chacune sur 100." };
  }

  return null;
}

/** Texte de la réponse chiffrée (montants masqués sans le droit de voir les finances). */
export function figuresAnswer(input: { periodLabel: string; orderCount: number; revenueCents: number; marginCents: number; marginRate: number; previousRevenueCents?: number; seesFinances: boolean; toShip?: number }): string {
  const sales = input.orderCount === 0 ? "aucune vente" : `${input.orderCount} vente${input.orderCount > 1 ? "s" : ""}`;
  const lines = [`${cap(input.periodLabel)} : ${sales}.`];
  if (input.seesFinances && input.orderCount > 0) {
    lines.push(`Chiffre d'affaires : ${euros(input.revenueCents)}. Bénéfice : ${euros(input.marginCents)} (${Math.round(input.marginRate * 100)} % du chiffre d'affaires).`);
    if (input.previousRevenueCents !== undefined && input.previousRevenueCents > 0) {
      const d = Math.round(((input.revenueCents - input.previousRevenueCents) / input.previousRevenueCents) * 100);
      lines.push(d === 0 ? "Autant que sur la période précédente." : `${d > 0 ? "+" : "−"}${Math.abs(d)} % par rapport à la période précédente.`);
    }
  } else if (!input.seesFinances && input.orderCount > 0) {
    lines.push("Les montants ne sont visibles que pour les personnes qui ont accès aux finances.");
  }
  if (input.toShip) lines.push(`${input.toShip} commande${input.toShip > 1 ? "s" : ""} à traiter (en attente ou à envoyer).`);
  return lines.join("\n\n");
}
