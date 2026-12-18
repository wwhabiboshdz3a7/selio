import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { findSellForm, hasLoggedInHeader, parseCurrentMember, wardrobeItemRefs } from "./v1-tools";
import { parseItemPage } from "./v1";
import type { MinimalDocument } from "./dom";
import { parseInboxDocumentLoose } from "./v1-inbox";

/**
 * Pages du VRAI Vinted (décembre 2026, compte connecté), anonymisées par scripts/anonymiser-page-vinted.py :
 * structure d'origine (balises, data-testid, rôles), contenu personnel remplacé, scripts et styles retirés.
 */
const dir = new URL("../fixtures/reel/", import.meta.url).pathname;
function load(name: string): MinimalDocument {
  const w = new Window({ url: "https://www.vinted.fr/", settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true } });
  w.document.write(readFileSync(`${dir}${name}.anon.html`, "utf8"));
  return w.document as unknown as MinimalDocument;
}

describe("vrai Vinted (pages anonymisées)", () => {
  it("son propre profil : membre connecté reconnu (numéro et pseudo)", () => {
    expect(parseCurrentMember(load("profil-dressing"))).toEqual({ state: "logged_in", memberId: "1000000", handle: "pseudo-exemple", source: "dom" });
  });

  it("autres pages : menu du compte détecté, sans confondre le vendeur d'une annonce avec soi", () => {
    for (const p of ["annonce", "messagerie", "vendre", "aide-ce-que-tu-peux-vendre"]) {
      const doc = load(p);
      expect(hasLoggedInHeader(doc), p).toBe(true);
      const m = parseCurrentMember(doc);
      expect(m.state, p).toBe("unknown");
      if (m.state === "unknown") expect(m.diagnostic.userMenu, p).toBe(1);
    }
  });

  it("dressing : cartes d'annonce `product-item-id-…` reconnues", () => {
    expect(wardrobeItemRefs(load("profil-dressing")).length).toBe(2);
  });

  it("page d'une annonce : titre, prix, état, marque, photos, vendeur", () => {
    const r = parseItemPage(load("annonce"), "https://www.vinted.fr/items/1000000-article-exemple");
    expect(r.ok).toBe(true);
    expect(r.data?.title).toBeTruthy();
    expect(r.data?.priceCents).toBe(1600);
    expect(r.data?.condition).toBe("new_without_tags");
    expect(r.data?.brand).toBeTruthy();
    expect(r.data?.photoUrls.length).toBeGreaterThan(0);
    expect(r.data?.sellerHandle).toBe("pseudo-exemple");
  });

  it("messagerie : lignes `inbox-list-item-<identifiant>` lues sans lien", () => {
    const r = parseInboxDocumentLoose(load("messagerie"), "https://www.vinted.fr/inbox");
    expect(r?.entries.length).toBeGreaterThanOrEqual(10);
    expect(r?.entries[0]?.ref).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("formulaire « Vends ton article » : titre, description et prix trouvés", () => {
    expect(findSellForm(load("vendre")).missing).toEqual([]);
  });
});
