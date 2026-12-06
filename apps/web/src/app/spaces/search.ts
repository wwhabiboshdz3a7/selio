import type { ReactNode } from "react";
import { MANAGER_FEATURES, MANAGER_GROUPS, SPACES, SPACE_GROUPS, type FeatureId, type SpaceId } from "./spaces";

/**
 * Recherche du hub (et du sélecteur d'espace) : retrouver une filiale par son nom, ses autres noms et ce qu'on
 * y fait (« track », « tendances », « achat », « annonces », « messages »…), et les pages principales de chaque
 * filiale. Fonctions pures : l'index se construit depuis les menus (spaces.tsx), la recherche ne dépend de rien
 * d'autre. Sans accents ni majuscules : « negociation » trouve « Négociation par IA ».
 */
export type SearchKind = "filiale" | "feature" | "page";

export interface SearchEntry {
  key: string;
  kind: SearchKind;
  label: string;
  /** Ligne d'aide : slogan de la filiale, ou « Page de Selio Track ». */
  hint: string;
  to: string;
  /** Filiale d'appartenance (accès, cadenas, teinte). Selio Cloud et Selio Agent relèvent de Selio Manager. */
  filiale: SpaceId;
  /** Selio Cloud ou Selio Agent (teinte propre). */
  feature?: FeatureId;
  icon: ReactNode;
  /** Mots du nom (comparés en priorité). */
  words: string[];
  /** Autres noms et mots-clés (« tendances », « achat »…). */
  terms: string[];
  /** Texte complet, pour une correspondance au milieu d'un mot. */
  haystack: string;
}

/** Autres noms et ce qu'on fait dans chaque filiale : ce que les clients tapent, pas seulement le nom officiel. */
const FILIALE_TERMS: Record<SpaceId, string[]> = {
  selio: ["manager", "gestion", "gerer", "stock", "articles", "dressing", "messagerie", "messages", "acheteurs", "commandes", "ventes", "marges", "clients", "negociation", "relances", "automatisation", "automatisations", "multi-comptes", "analyses", "tableau de bord", "vue d'ensemble"],
  studio: ["studio", "annonces", "annonce", "generateur", "generer", "creer", "creation", "photos", "description", "titre", "redaction", "ia", "photos portees", "performances"],
  track: ["track", "marche", "tendances", "tendance", "analyse", "filtres", "niches", "niche", "prix", "estimation", "recherche par photo", "opportunites", "statistiques", "sourcing"],
  bot: ["bot", "radar", "achat", "achats", "acheter", "bonnes affaires", "affaires", "recherches", "alertes", "achat automatique", "achat rapide", "1 clic"],
  generateur: ["compte", "comptes", "creation de compte", "accompagnement", "checklist", "devis", "restriction", "configuration", "services"],
};

const FEATURE_TERMS: Record<FeatureId, string[]> = {
  cloud: ["cloud", "a distance", "ordinateur eteint", "automatisations", "navigateur", "journal"],
  agents: ["agent", "agents", "equipe", "membres", "roles", "acces", "delegation", "marque blanche", "agence", "prestataires"],
};

/** Mots-clés de pages dont le nom ne dit pas tout (« messages » → Messagerie). */
const PAGE_TERMS: Record<string, string[]> = {
  "/app/messages": ["messages", "conversations", "acheteurs", "repondre"],
  "/app/items": ["stock", "articles", "inventaire"],
  "/app/orders": ["ventes", "expedier", "bordereaux"],
  "/app/analytics": ["chiffre d'affaires", "statistiques", "marges"],
  "/app/comptabilite": ["comptabilité", "livre des recettes", "registre des achats", "urssaf", "déclaration", "micro-entreprise"],
  "/app/radar": ["bonnes affaires", "recherches", "alertes"],
  "/app/purchase": ["achats", "valider", "acheter"],
  "/bot/achat-auto": ["achat automatique", "acheter"],
  "/track/filtres": ["tendances", "suivi"],
  "/track/photo": ["photo", "estimation", "prix"],
  "/studio": ["generateur", "annonce", "creer"],
  "/studio/annonces": ["annonces", "historique"],
  "/comptes": ["checklist", "devis", "creation de compte"],
};

/** Mot de la marque : « selio » (ou son début) seul désigne toutes les filiales, pas une page. */
const BRAND = "selio";

export function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function tokens(text: string): string[] {
  return normalize(text).split(" ").filter(Boolean);
}

function entryOf(base: Omit<SearchEntry, "words" | "terms" | "haystack">, terms: string[]): SearchEntry {
  const words = tokens(base.label).filter((w) => w !== BRAND);
  const termWords = terms.flatMap(tokens);
  return { ...base, words, terms: termWords, haystack: normalize([base.label, base.hint, ...terms].join(" ")) };
}

/** Index : les cinq filiales, Selio Cloud et Selio Agent, puis les pages propres à chaque filiale (sans doublon). */
export function buildSearchIndex(): SearchEntry[] {
  const entries: SearchEntry[] = [];
  for (const s of SPACES) entries.push(entryOf({ key: `filiale:${s.id}`, kind: "filiale", label: s.name, hint: s.tagline, to: s.home, filiale: s.id, icon: s.icon }, [s.short, ...FILIALE_TERMS[s.id]]));
  for (const f of MANAGER_FEATURES) entries.push(entryOf({ key: `feature:${f.id}`, kind: "feature", label: f.name, hint: `Intégré à Selio Manager · ${f.tagline}`, to: f.home, filiale: "selio", feature: f.id, icon: f.icon }, [f.short, ...FEATURE_TERMS[f.id]]));
  const seen = new Set<string>([...SPACES.map((s) => s.home), ...MANAGER_FEATURES.map((f) => f.home), "/app/settings"]);
  const pageGroups: [SpaceId, typeof MANAGER_GROUPS][] = [
    ...SPACES.filter((s) => s.id !== "selio").map((s) => [s.id, SPACE_GROUPS[s.id as Exclude<SpaceId, "selio">]] as [SpaceId, typeof MANAGER_GROUPS]),
    ["selio", MANAGER_GROUPS],
  ];
  for (const [filiale, groups] of pageGroups) {
    const owner = SPACES.find((s) => s.id === filiale)!;
    for (const g of groups) {
      if (g.crossLinks) continue;
      for (const it of [...g.items, ...g.items.flatMap((i) => i.children ?? [])]) {
        if (seen.has(it.to)) continue;
        seen.add(it.to);
        entries.push(entryOf({ key: `page:${it.to}`, kind: "page", label: it.label, hint: it.hint ? `${owner.name} · ${it.hint}` : `Page de ${owner.name}`, to: it.to, filiale, icon: it.icon }, [owner.short, ...(PAGE_TERMS[it.to] ?? [])]));
      }
    }
  }
  return entries;
}

/** Score d'un mot tapé sur une entrée : nom (début de mot) > autres noms et mots-clés > milieu de mot. */
function tokenScore(entry: SearchEntry, t: string): number {
  if (entry.words.some((w) => w === t)) return 12;
  if (entry.words.some((w) => w.startsWith(t))) return 10;
  if (entry.terms.some((w) => w === t)) return 8;
  if (entry.terms.some((w) => w.startsWith(t))) return 6;
  if (t.length >= 3 && entry.haystack.includes(t)) return 3;
  return 0;
}

const KIND_ORDER: Record<SearchKind, number> = { filiale: 0, feature: 1, page: 2 };

/**
 * Résultats d'une recherche, du plus pertinent au moins pertinent. Tous les mots tapés doivent se retrouver
 * (« bonnes affaires »). « Selio » seul liste les filiales ; « Selio Track » met Selio Track en tête, puis les
 * autres filiales, puis les pages de Track.
 */
export function searchEntries(index: readonly SearchEntry[], query: string, limit = 10): SearchEntry[] {
  const all = tokens(query);
  if (all.length === 0) return [];
  const isBrand = (t: string) => t.length >= 3 && BRAND.startsWith(t);
  const brand = all.some(isBrand);
  const specific = all.filter((t) => !isBrand(t));
  const filiales = index.filter((e) => e.kind !== "page");
  if (specific.length === 0) return brand ? filiales.slice(0, limit) : [];
  const scored = index
    .map((entry, i) => {
      const scores = specific.map((t) => tokenScore(entry, t));
      // Une filiale trouvée passe avant ses pages (« achat » : Selio Bot, puis « Achat automatique ») ; le nom
      // exact d'une page passe avant tout (« messagerie » : la page Messagerie).
      const exact = entry.words.join(" ") === specific.join(" ") ? 10 : 0;
      const bonus = (entry.kind === "page" ? 0 : 5) + exact;
      return { entry, i, ok: scores.every((s) => s > 0), score: scores.reduce((a, b) => a + b, 0) + bonus };
    })
    .filter((r) => r.ok)
    .sort((a, b) => b.score - a.score || KIND_ORDER[a.entry.kind] - KIND_ORDER[b.entry.kind] || a.i - b.i)
    .map((r) => r.entry);
  if (!brand) return scored.slice(0, limit);
  // Le nom de la marque est tapé : les filiales trouvées, puis les autres filiales, puis les pages trouvées.
  const others = filiales.filter((f) => f.kind === "filiale" && !scored.includes(f));
  return [...scored.filter((e) => e.kind !== "page"), ...others, ...scored.filter((e) => e.kind === "page")].slice(0, limit);
}
