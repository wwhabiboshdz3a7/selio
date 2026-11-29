import { describe, expect, it } from "vitest";
import { buildSearchIndex, normalize, searchEntries } from "./search";

const index = buildSearchIndex();
const labels = (q: string, limit?: number) => searchEntries(index, q, limit).map((e) => e.label);

describe("recherche des filiales et de leurs pages", () => {
  it("indexe les cinq filiales, Selio Cloud et Selio Agent, puis leurs pages, sans doublon ni lien croisé", () => {
    expect(index.filter((e) => e.kind === "filiale").map((e) => e.label)).toEqual(["Selio Manager", "Selio Studio", "Selio Track", "Selio Bot", "Selio Compte"]);
    expect(index.filter((e) => e.kind === "feature").map((e) => e.label)).toEqual(["Selio Cloud", "Selio Agent"]);
    const tos = index.map((e) => e.to);
    expect(new Set(tos).size).toBe(tos.length);
    // Pages principales : chacune rattachée à sa filiale.
    expect(index.find((e) => e.to === "/track/niches")).toMatchObject({ kind: "page", filiale: "track", label: "Scans de niche" });
    expect(index.find((e) => e.to === "/app/radar")).toMatchObject({ kind: "page", filiale: "bot" });
    expect(index.find((e) => e.to === "/app/messages")).toMatchObject({ kind: "page", filiale: "selio", label: "Messagerie" });
    expect(index.find((e) => e.to === "/cloud/journal")).toMatchObject({ kind: "page", filiale: "selio" });
    // Les liens « Ouvrir Selio Track » du menu du Manager ne deviennent pas des pages.
    expect(index.some((e) => e.label.startsWith("Ouvrir "))).toBe(false);
  });

  it("« Selio Track » : Selio Track en tête, puis les autres filiales, puis les pages de Track", () => {
    const r = searchEntries(index, "Selio Track", 20);
    expect(r[0]!.label).toBe("Selio Track");
    expect(r.slice(1, 5).map((e) => e.label)).toEqual(["Selio Manager", "Selio Studio", "Selio Bot", "Selio Compte"]);
    expect(r.slice(5).every((e) => e.kind === "page" && e.filiale === "track")).toBe(true);
    expect(r.slice(5).map((e) => e.to)).toContain("/track/filtres");
    // « Selio » seul : toutes les filiales (et les fonctionnalités intégrées), aucune page.
    expect(labels("selio")).toEqual(["Selio Manager", "Selio Studio", "Selio Track", "Selio Bot", "Selio Compte", "Selio Cloud", "Selio Agent"]);
    expect(labels("SEL")).toEqual(labels("selio"));
  });

  it("par nom, autre nom et ce qu'on y fait, sans accents ni majuscules", () => {
    expect(labels("track")[0]).toBe("Selio Track");
    expect(labels("tra")[0]).toBe("Selio Track");
    expect(labels("tendances")[0]).toBe("Selio Track");
    expect(labels("bot")[0]).toBe("Selio Bot");
    expect(labels("radar")[0]).toBe("Selio Bot");
    expect(labels("achat")[0]).toBe("Selio Bot");
    expect(labels("achat")).toContain("Achat automatique");
    expect(labels("annonces")[0]).toBe("Selio Studio");
    expect(labels("annonces")).toContain("Annonces générées");
    expect(labels("studio")[0]).toBe("Selio Studio");
    expect(labels("messages")).toEqual(expect.arrayContaining(["Selio Manager", "Messagerie"]));
    // Le nom exact d'une page la met en tête.
    expect(labels("messagerie")[0]).toBe("Messagerie");
    expect(labels("filtres suivis")[0]).toBe("Filtres suivis");
    expect(labels("manager")[0]).toBe("Selio Manager");
    expect(labels("compte")[0]).toBe("Selio Compte");
    expect(labels("equipe")[0]).toBe("Selio Agent");
    expect(labels("Négociation")).toContain("Négociation par IA");
    expect(labels("negociation")).toEqual(labels("NÉGOCIATION"));
    // Tous les mots doivent se retrouver.
    expect(labels("bonnes affaires")[0]).toBe("Selio Bot");
    expect(labels("scans niche")).toEqual(["Scans de niche"]);
    expect(labels("zzz")).toEqual([]);
    expect(labels("   ")).toEqual([]);
    expect(normalize("Selio Créé — à l'Étiquette")).toBe("selio cree a l etiquette");
  });

  it("limite le nombre de résultats", () => {
    expect(searchEntries(index, "selio", 3)).toHaveLength(3);
    expect(searchEntries(index, "a").length).toBeLessThanOrEqual(10);
  });
});
