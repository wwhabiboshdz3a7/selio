import { describe, expect, it } from "vitest";
import { relistDecision, replaceRelisted } from "./stock-relist";

const sale = { id: "c1", provider: "vinted", status: "connected", usage: "sale" };
const sale2 = { id: "c2", provider: "vinted", status: "connected", usage: "sale" };
const buy = { id: "c3", provider: "vinted", status: "connected", usage: "purchase" };
const item = { id: "i1", connectionId: "c1", photos: [{}], listedPriceCents: 1500 };
const on = { enabled: true, connectionIds: [], itemIds: ["i1"] };

describe("remise en ligne des articles vendus", () => {
  it("republie un article coché sur son compte", () => {
    expect(relistDecision(on, item, [sale, sale2])).toEqual({ relist: true, connectionId: "c1" });
  });
  it("ne fait rien si coupé ou si l'article n'est pas coché", () => {
    expect(relistDecision({ ...on, enabled: false }, item, [sale])).toEqual({ relist: false, reason: "off" });
    expect(relistDecision({ ...on, itemIds: [] }, item, [sale])).toEqual({ relist: false, reason: "not_selected" });
  });
  it("respecte les comptes choisis", () => {
    expect(relistDecision({ ...on, connectionIds: ["c2"] }, item, [sale, sale2])).toEqual({ relist: false, reason: "out_of_scope" });
    // Comptes concernés de la gestion de stock (sélecteur commun).
    expect(relistDecision(on, item, [sale, sale2], ["c2"])).toEqual({ relist: false, reason: "out_of_scope" });
    expect(relistDecision(on, item, [sale, sale2], ["c1"])).toEqual({ relist: true, connectionId: "c1" });
  });
  it("article sans compte : le seul compte de vente, jamais un compte achat", () => {
    expect(relistDecision(on, { ...item, connectionId: null }, [sale, buy])).toEqual({ relist: true, connectionId: "c1" });
    expect(relistDecision(on, { ...item, connectionId: null }, [sale, sale2])).toEqual({ relist: false, reason: "no_account" });
    expect(relistDecision(on, { ...item, connectionId: "c3" }, [buy])).toEqual({ relist: false, reason: "no_account" });
  });
  it("refuse sans photo ou sans prix", () => {
    expect(relistDecision(on, { ...item, photos: [] }, [sale])).toEqual({ relist: false, reason: "no_photo" });
    expect(relistDecision(on, { ...item, listedPriceCents: null }, [sale])).toEqual({ relist: false, reason: "no_price" });
  });
  it("le nouvel article remplace le vendu dans la liste", () => {
    expect(replaceRelisted(["a", "i1", "b"], "i1", "n1")).toEqual(["a", "n1", "b"]);
  });
});
