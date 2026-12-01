import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { parseItemPage, type MinimalDocument } from "./adapters/index";

/** Page d'annonce à la structure RÉELLE de Vinted (relevée le 1er décembre 2026), valeurs fictives. */
const html = readFileSync(new URL("./fixtures/item-page.real-structure.html", import.meta.url), "utf8");

describe("page d'annonce réelle de Vinted", () => {
  it("marque par le lien de la marque (jamais le bouton « Menu relatif à la marque » ni le fil d'Ariane), taille sans libellé ni lien d'aide, photos", () => {
    const url = "https://www.vinted.fr/items/10017683107-maillot-fictif";
    const win = new Window({ url });
    win.document.write(html);
    const r = parseItemPage(win.document as unknown as MinimalDocument, url);
    expect(r.ok).toBe(true);
    expect(r.data).toMatchObject({ externalRef: "10017683107", title: "Maillot fictif", brand: "Nike", size: "M", condition: "new_without_tags", priceCents: 4000 });
    expect(r.data!.photoUrls).toEqual(["https://images1.vinted.net/t/01_fictive/f800/1.jpeg", "https://images1.vinted.net/t/01_fictive/f800/2.jpeg"]);
  });
});
