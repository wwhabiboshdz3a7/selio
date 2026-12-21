import { describe, expect, it } from "vitest";
import { FILTERS_EXPORT_FORMAT } from "@selio/contracts";
import { parseCsv } from "./csv";
import { buildFiltersExport, classifyFilterRows, filterCriteriaKey, filtersToCsv, parseFiltersFile, rowsToImportPayload, type ClassifyContext } from "./filters-io";

const fakeParseUrl = (url: string) => {
  if (!url.startsWith("https://www.vinted.fr/catalog")) return null;
  const u = new URL(url);
  const ignored = u.searchParams.has("brand_ids[]") ? ["marques (identifiants Vinted)"] : [];
  return { keywords: [u.searchParams.get("search_text") ?? ""].filter(Boolean), maxPriceCents: u.searchParams.get("price_to") ? Number(u.searchParams.get("price_to")) * 100 : null, ignored };
};

const ctx = (over: Partial<ClassifyContext> = {}): ClassifyContext => ({
  botKeys: new Set(), trackKeys: new Set(), trackKeyOf: filterCriteriaKey,
  track: { available: true, remaining: 25, unavailableMessage: "Track est compris à partir de Pro", quotaMessage: "Limite de l'offre atteinte" },
  ...over,
});

describe("Import de filtres : CSV d'un tableur ou d'un autre outil", () => {
  it("reconnaît les colonnes françaises et anglaises, convertit les montants, signale ligne par ligne", () => {
    const csv = [
      "Nom;Mots-clés;Marque;Taille;Catégorie;État;Prix max;Actif;Colonne inconnue",
      "Levi's 501;jean 501;Levi's;W32|W33;Hommes;Très bon état;25,50 €;oui;x",
      ";;Carhartt;;men;new_with_tags;40;non;",
      "Vide;;;;;;;;",
      "Catégorie bizarre;robe;;;Voitures;Abîmé;abc;peut-être;",
    ].join("\n");
    const p = parseFiltersFile(csv);
    expect(p.format).toBe("csv");
    expect(p.warnings[0]).toMatch(/Colonne inconnue/);
    expect(p.rows).toHaveLength(4);
    expect(p.rows[0]).toMatchObject({ line: 2, target: "bot", name: "Levi's 501", enabled: true, criteria: { keywords: ["jean 501"], brands: ["Levi's"], sizes: ["W32", "W33"], categories: ["men"], conditions: ["very_good"], maxPriceCents: 2550 }, errors: [] });
    expect(p.rows[1]).toMatchObject({ name: "Carhartt · Homme · ≤ 40 €", enabled: false, criteria: { categories: ["men"], conditions: ["new_with_tags"], maxPriceCents: 4000 } });
    expect(p.rows[2]!.errors[0]).toMatch(/Aucun critère/);
    const odd = p.rows[3]!;
    expect(odd.errors).toEqual([]);
    expect(odd.warnings.join(" ")).toMatch(/Catégorie « Voitures » inconnue/);
    expect(odd.warnings.join(" ")).toMatch(/État « Abîmé » inconnu/);
    expect(odd.warnings.join(" ")).toMatch(/Prix maximum illisible/);
    expect(odd.criteria.maxPriceCents).toBe(5000);
  });

  it("convertit une adresse de recherche Vinted en critères (mots-clés, prix max) et dit ce qui n'est pas repris", () => {
    const csv = "name,url,price_min\nAlerte,https://www.vinted.fr/catalog?search_text=nike%20air&price_to=30&brand_ids[]=53,5\nMauvaise,https://example.com/catalog?search_text=x,\n";
    const p = parseFiltersFile(csv, { parseUrl: fakeParseUrl });
    expect(p.rows[0]).toMatchObject({ name: "Alerte", criteria: { keywords: ["nike air"], maxPriceCents: 3000 }, errors: [] });
    expect(p.rows[0]!.warnings.join(" ")).toMatch(/marques \(identifiants Vinted\)/);
    // Le prix minimum est désormais repris (colonne prix_min vide ici : rien à signaler).
    expect(p.rows[0]!.warnings.join(" ")).not.toMatch(/Prix minimum/);
    expect(p.rows[1]!.errors[0]).toMatch(/Aucun critère/);
    expect(p.rows[1]!.warnings[0]).toMatch(/pas une page de recherche Vinted/);
  });

  it("migration depuis V-Tools : une liste de liens de recherche Vinted collés, un par ligne, avec ou sans nom", () => {
    const text = "Mes recherches V-Tools\n1. Nike TN : https://www.vinted.fr/catalog?search_text=nike%20tn&price_to=40\nhttps://www.vinted.fr/catalog?search_text=carhartt\n";
    const p = parseFiltersFile(text, { parseUrl: fakeParseUrl });
    expect(p.format).toBe("csv");
    expect(p.rows).toHaveLength(2);
    expect(p.rows[0]).toMatchObject({ name: "Nike TN", criteria: { keywords: ["nike tn"], maxPriceCents: 4000 }, errors: [] });
    expect(p.rows[1]!.criteria.keywords).toEqual(["carhartt"]);
    expect(p.warnings[0]).toMatch(/1 ligne\(s\) sans lien/);
    expect(parseFiltersFile("bonjour\nrien ici").format).toBe("unknown");
  });

  it("nettoie et borne les textes non fiables (contrôle, longueur, nombre)", () => {
    const longName = "N".repeat(300);
    const brands = Array.from({ length: 30 }, (_, i) => `Marque${i}`).join("|");
    const p = parseFiltersFile(`nom;marques\n"${longName}\u0007";${brands}\n`);
    expect(p.rows[0]!.name).toHaveLength(120);
    expect(p.rows[0]!.criteria.brands).toHaveLength(20);
    expect(p.rows[0]!.warnings.join(" ")).toMatch(/20 au plus/);
  });

  it("ne reconnaît pas un CSV sans colonne de filtre, ni un JSON illisible ; borne le nombre de lignes", () => {
    expect(parseFiltersFile("date;montant\n2026-01-01;12").format).toBe("unknown");
    expect(parseFiltersFile("{pas du json").format).toBe("unknown");
    expect(parseFiltersFile("").format).toBe("unknown");
    const many = "mots_cles\n" + Array.from({ length: 1205 }, (_, i) => `mot${i}`).join("\n");
    const p = parseFiltersFile(many);
    expect(p.rows).toHaveLength(1000);
    expect(p.truncated).toBe(true);
  });
});

describe("Import de filtres : JSON générique et export Selio", () => {
  it("lit un tableau d'objets (ou un objet qui en contient un)", () => {
    const p = parseFiltersFile(JSON.stringify({ saved_searches: [{ title: "Sézane", query: "robe", brands: ["Sézane"], max_price: 45.9, enabled: false }, { foo: 1 }] }));
    expect(p.format).toBe("json");
    expect(p.rows[0]).toMatchObject({ name: "Sézane", enabled: false, criteria: { keywords: ["robe"], brands: ["Sézane"], maxPriceCents: 4590 } });
    expect(p.rows[1]!.errors.length).toBe(1);
  });

  it("export JSON complet → réimport identique (sans identifiants, sans compte Achat, sans activation de l'achat automatique)", () => {
    const search = { name: "Levi's", enabled: true, criteria: { keywords: ["501"], brands: ["Levi's"], sizes: ["W32"], categories: ["men" as const], conditions: ["good" as const], maxPriceCents: 3000, minPriceCents: 1000, keywordMatch: "word" as const, vintedParams: "", excludedKeywords: ["lot"], excludedBrands: ["Zara"] }, budgetCents: 15000, targetMarginRate: 0.35, targetMarginCents: 1500, source: "cloud" as const, id: "s1", connectionId: "c1", priority: true };
    const file = buildFiltersExport({ exportedAt: "2026-11-28T10:00:00.000Z", searches: [search], trackFilters: [{ name: "Track A", enabled: false, criteria: search.criteria }], settings: { radar: { alertMinScore: 80 }, autoBuy: { threshold: 90, enabled: true } as never } });
    const text = JSON.stringify(file);
    expect(text).not.toMatch(/connectionId|priority|"id"|"enabled":true,"threshold"/);
    expect(file.format).toBe(FILTERS_EXPORT_FORMAT);
    const p = parseFiltersFile(text);
    expect(p.format).toBe("selio");
    expect(p.rows.map((r) => r.target)).toEqual(["bot", "track"]);
    expect(p.rows[0]).toMatchObject({ name: "Levi's", criteria: search.criteria, bot: { budgetCents: 15000, targetMarginRate: 0.35, targetMarginCents: 1500, source: "cloud" }, errors: [] });
    expect(p.rows[1]).toMatchObject({ name: "Track A", enabled: false });
    expect(p.settings).toEqual({ radar: { alertMinScore: 80 }, autoBuy: { threshold: 90 } });
  });

  it("CSV d'export : formules neutralisées, relu par l'import avec les mêmes critères", () => {
    const csv = filtersToCsv({ searches: [{ name: "=HYPERLINK(\"http://x\")", enabled: true, criteria: { keywords: ["+cmd"], brands: ["@marque"], sizes: [], categories: [], conditions: [], maxPriceCents: 1999, minPriceCents: 0, keywordMatch: "search" as const, excludedKeywords: [], excludedBrands: [], vintedParams: "" }, targetMarginRate: 0.01 }] }, { searchUrl: () => "https://www.vinted.fr/catalog?search_text=x" });
    const cells = parseCsv(csv)[1]!;
    expect(cells[1]).toBe("'=HYPERLINK(\"http://x\")");
    expect(cells[3]).toBe("'+cmd");
    expect(cells[4]).toBe("'@marque");
    const back = parseFiltersFile(csv);
    expect(back.rows[0]!.criteria.maxPriceCents).toBe(1999);
    expect(back.rows[0]!.bot.targetMarginRate).toBe(0.01);
  });
});

describe("Aperçu : doublons, limite de l'offre, Track non compris", () => {
  const rows = parseFiltersFile("cible;mots_cles;marques\nbot;jean;Levi's\nbot;Jean;LEVI'S\nbot;robe;\ntrack;pull;\ntrack;veste;\ntrack;manteau;\n").rows;

  it("marque doublons (existant ou plus haut), hors limite au-delà du quota Track", () => {
    const out = classifyFilterRows(rows, ctx({ botKeys: new Set([filterCriteriaKey({ keywords: ["robe"] })]), track: { available: true, remaining: 2, unavailableMessage: "-", quotaMessage: "Limite atteinte (25 en Agence)" } }));
    expect(out.map((r) => r.status)).toEqual(["ready", "duplicate", "duplicate", "ready", "ready", "over_quota"]);
    expect(out[1]!.errors[0]).toMatch(/ligne 2/);
    expect(out[2]!.errors[0]).toMatch(/existe déjà/);
    expect(out[5]!.errors[0]).toMatch(/25 en Agence/);
  });

  it("Track non compris : lignes Track en erreur avec le message de l'offre", () => {
    const out = classifyFilterRows(rows, ctx({ track: { available: false, remaining: 0, unavailableMessage: "Track est compris à partir de Pro", quotaMessage: "-" } }));
    expect(out.filter((r) => r.target === "track").every((r) => r.status === "error" && r.errors[0] === "Track est compris à partir de Pro")).toBe(true);
  });

  it("charge utile de confirmation (après une archive) : relue à l'identique", () => {
    const parsed = parseFiltersFile("nom;mots_cles;marge_cible_pct;budget\nA;jean;1 %;120\nB;;;\n", { origin: "export/a.csv" });
    const again = parseFiltersFile(rowsToImportPayload(parsed.rows));
    expect(again.rows).toHaveLength(1);
    expect(again.rows[0]).toMatchObject({ name: "A", origin: "export/a.csv", criteria: parsed.rows[0]!.criteria, bot: { targetMarginRate: 0.01, budgetCents: 12000 } });
  });
});

const keptParseUrl = (url: string) => {
  const u = new URL(url);
  if (!/vinted\./.test(u.host)) return null;
  const ids = u.searchParams.getAll("brand_ids[]");
  return { keywords: [u.searchParams.get("search_text") ?? ""].filter(Boolean), maxPriceCents: null, ignored: [], vintedParams: ids.map((v) => `brand_ids%5B%5D=${v}`).join("&") };
};

describe("collage en masse depuis V-Tools", () => {
  it("page HTML copiée : chaque lien Vinted devient un filtre, nommé par le texte du lien, sans doublon", () => {
    const html = '<html><body><ul><li><a href="https://www.vinted.fr/catalog?search_text=nike%20tn&amp;brand_ids[]=53&amp;price_to=40">Nike <b>TN</b></a></li><li><a href="https://www.vinted.fr/catalog?search_text=nike%20tn&amp;brand_ids[]=53&amp;price_to=40">doublon</a></li><li><a href="https://www.vinted.fr/catalog?search_text=levis%20501">https://www.vinted.fr/catalog?search_text=levis%20501</a></li><li><a href="https://exemple.com">autre</a></li></ul></body></html>';
    const p = parseFiltersFile(html, { parseUrl: keptParseUrl });
    expect(p.rows.map((r) => r.name)).toEqual(["Nike TN", expect.any(String)]);
    expect(p.rows[0]!.criteria.vintedParams).toContain("brand_ids");
  });

  it("plusieurs liens sur une même ligne sont tous repris", () => {
    const p = parseFiltersFile("https://www.vinted.fr/catalog?search_text=a https://www.vinted.be/catalog?search_text=b, https://www.vinted.fr/catalog?search_text=c", { parseUrl: keptParseUrl });
    expect(p.rows.length).toBe(3);
  });
});

describe("noms automatiques des filtres importés", () => {
  it("lisibles d'un coup d'œil, jamais « Filtre importé N » quand il y a un critère", async () => {
    const { autoFilterName } = await import("./filters-io");
    expect(autoFilterName({ brands: ["Nike"], keywords: ["tn"], sizes: ["42"], categories: ["men"], maxPriceCents: 4000 })).toBe("Nike tn · Homme · T. 42 · ≤ 40 €");
    expect(autoFilterName({ brands: [], keywords: [], sizes: [], categories: [], maxPriceCents: 2500, vintedParams: "brand_ids%5B%5D=53&size_ids%5B%5D=207&brand_ids%5B%5D=14" })).toBe("Recherche Vinted (marques, tailles) · ≤ 25 €");
  });
});
