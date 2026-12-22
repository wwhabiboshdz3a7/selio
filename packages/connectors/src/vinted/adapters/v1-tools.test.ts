import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { parseHtmlDocument } from "./html";
import type { MinimalDocument } from "./dom";
import {
  findSellForm, findShippingLabelLinks, isSellPage, itemSellerMemberId, memberFromHref, parseCurrentMember, parseFavoriteNotifications, toolsPageDiagnostic, wardrobeItemRefs, wardrobeMemberId,
} from "./v1-tools";

/** Adaptateur « outils » (extension 0.3.0) sur des fixtures SYNTHÉTIQUES : aucune page réelle de Vinted n'a été observée. */
const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

/** Même résultat sur un vrai DOM (happy-dom) et sur le lecteur HTML minimal. */
function both(name: string): MinimalDocument[] {
  const html = fixture(name);
  const win = new Window({ url: "https://www.vinted.fr/" });
  win.document.write(html);
  return [win.document as unknown as MinimalDocument, parseHtmlDocument(html)];
}

describe("membre connecté", () => {
  it("lu dans le JSON déjà chargé par la page (clé du compte connecté, jamais le profil affiché)", () => {
    for (const doc of both("wardrobe-own.v1.html")) expect(parseCurrentMember(doc)).toEqual({ state: "logged_in", memberId: "123456", handle: "ma_boutique", source: "json" });
  });
  it("sinon dans le menu du compte de l'en-tête, jamais le lien du vendeur de l'annonce", () => {
    for (const doc of both("header-dom-member.v1.html")) expect(parseCurrentMember(doc)).toEqual({ state: "logged_in", memberId: "777", handle: "achats_perso", source: "dom" });
  });
  it("visiteur non connecté : « logged_out » (le lien d'un vendeur dans la page ne compte pas)", () => {
    for (const doc of both("logged-out.v1.html")) expect(parseCurrentMember(doc)).toEqual({ state: "logged_out" });
  });
  it("structure inconnue : diagnostic de structure seulement, aucun texte de la page", () => {
    for (const doc of both("item-page.v1.html")) {
      const r = parseCurrentMember(doc);
      expect(r.state).toBe("unknown");
      const json = JSON.stringify(r);
      for (const forbidden of ["Veste", "Levi", "vendeur_demo", "Ignore"]) expect(json).not.toContain(forbidden);
      expect(toolsPageDiagnostic(doc).memberLinks).toBe(1);
    }
  });
  it("pseudo piégé ou numéro absent : refusés", () => {
    expect(memberFromHref("/member/45-%3Cb%3Ex%3C%2Fb%3E")).toEqual({ memberId: "45", handle: null, slug: true });
    expect(memberFromHref("/items/1")).toBeNull();
    const doc = parseHtmlDocument('<script type="application/json">{"currentUser":{"id":"abc","login":"x"}}</script><header><a data-testid="header--login-button" href="#">x</a></header>');
    expect(parseCurrentMember(doc).state).toBe("logged_out");
  });
});

describe("notifications « favori »", () => {
  it("seulement les mises en favori, sans doublon, pseudos piégés écartés", () => {
    for (const doc of both("notifications.v1.html")) {
      const list = parseFavoriteNotifications(doc);
      expect(list.map((n) => [n.buyerHandle, n.buyerMemberId, n.itemExternalRef])).toEqual([["acheteuse", "42", "4242"], ["curieux", "43", "999"]]);
      expect(list[0]).toMatchObject({ itemTitle: "Pull en laine", at: "2026-11-28T10:00:00+01:00" });
    }
  });
});

describe("bordereaux d'envoi", () => {
  it("liens https des domaines Vinted seulement, sans doublon ; un lien vers un autre site n'est jamais proposé", () => {
    for (const doc of both("orders-sold.v1.html")) {
      expect(findShippingLabelLinks(doc, "https://www.vinted.fr/my_orders/sold")).toEqual([
        { url: "https://www.vinted.fr/transactions/5001/shipping_label", ref: "5001" },
        { url: "https://www.vinted.fr/transactions/5002/label", ref: "5002" },
      ]);
    }
  });
});

describe("formulaire « Vendre » et dressing", () => {
  it("page « Vendre » reconnue par son adresse, champs trouvés", () => {
    expect(isSellPage("https://www.vinted.fr/items/new")).toBe(true);
    expect(isSellPage("https://www.vinted.fr/items/123-veste")).toBe(false);
    expect(isSellPage("https://evil.example/items/new")).toBe(false);
    for (const doc of both("sell-page.v1.html")) expect(findSellForm(doc)).toEqual({ found: ["title", "description", "price"], missing: [] });
  });
  it("annonces d'un dressing, numéro du membre du dressing, vendeur d'une annonce", () => {
    for (const doc of both("wardrobe-own.v1.html")) expect(wardrobeItemRefs(doc)).toEqual(["4242", "999"]);
    expect(wardrobeMemberId("https://www.vinted.fr/member/123456-ma_boutique")).toBe("123456");
    expect(wardrobeMemberId("https://evil.example/member/1")).toBeNull();
    for (const doc of both("item-page.v1.html")) expect(itemSellerMemberId(doc)).toBe("12345");
  });
});

describe("favoris lus par l'API des notifications", () => {
  it("garde les favoris (entry_type 20), lit pseudo, membre et annonce ; écarte le reste et les doublons", async () => {
    const { parseFavoriteNotificationsApi } = await import("./v1-tools");
    const json = JSON.stringify({ notifications: [
      { entry_type: 20, body: "**lea_m** a ajouté ton article à ses favoris", link: "https://www.vinted.fr/inbox/want_it/new?user_id=77&item_id=4242", subject_id: 4242, updated_at: "2026-12-20T10:00:00Z" },
      { entry_type: 20, body: "**lea_m** a ajouté ton article à ses favoris", link: "x?user_id=77", subject_id: 4242, updated_at: "2026-12-20T10:00:00Z" },
      { entry_type: 3, body: "Nouvelle évaluation", link: "", subject_id: 1 },
    ] });
    expect(parseFavoriteNotificationsApi(json)).toEqual([{ buyerHandle: "lea_m", buyerMemberId: "77", itemExternalRef: "4242", itemTitle: null, at: "2026-12-20T10:00:00.000Z" }]);
    expect(parseFavoriteNotificationsApi("<html>")).toBeNull();
  });
});

describe("membre connecté par l'API de Vinted (/api/v2/users/current)", () => {
  it("pseudo et numéro lus ; 401 = déconnecté ; réponse illisible = null", async () => {
    const { parseCurrentUserApi } = await import("./v1-tools");
    expect(parseCurrentUserApi(200, JSON.stringify({ user: { id: 123, login: "bl21ds" } }))).toEqual({ state: "logged_in", memberId: "123", handle: "bl21ds", source: "json" });
    expect(parseCurrentUserApi(401, "")).toEqual({ state: "logged_out" });
    expect(parseCurrentUserApi(200, "<html>")).toBeNull();
  });
});
