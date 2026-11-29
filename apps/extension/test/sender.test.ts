import { describe, expect, it } from "vitest";
import { senderAllowed, senderKind } from "../src/background/sender";
import { apiBaseAllowed, fromSelioPage, selioPatternsOf, urlMatchesPattern } from "../src/shared/site-bridge";

const ext = { id: "abcdefghijklmnopabcdefghijklmnop", baseUrl: "chrome-extension://abcdefghijklmnopabcdefghijklmnop/" };
const selio = { ...ext, selioPatterns: ["https://seliovprod.netlify.app/*", "http://localhost/*", "http://127.0.0.1/*"] };
const optionsUrl = `${ext.baseUrl}options.html`;
const vinted = "https://www.vinted.fr/items/1-veste";
const site = "https://seliovprod.netlify.app/app/onboarding";

describe("senderAllowed (compatibilité)", () => {
  it("accepte la page d'options ouverte dans un onglet (association du jeton)", () => {
    expect(senderAllowed({ id: ext.id, url: optionsUrl, tab: { url: optionsUrl } }, false, ext)).toBe(true);
  });
  it("accepte la popup (sans onglet)", () => {
    expect(senderAllowed({ id: ext.id, url: `${ext.baseUrl}popup.html` }, false, ext)).toBe(true);
  });
  it("refuse qu'un script de page Vinted envoie un message réservé aux pages de l'extension", () => {
    expect(senderAllowed({ id: ext.id, url: vinted, tab: { url: vinted } }, false, ext)).toBe(false);
  });
  it("accepte une capture depuis un onglet Vinted, la refuse ailleurs", () => {
    expect(senderAllowed({ id: ext.id, url: vinted, tab: { url: vinted } }, true, ext)).toBe(true);
    expect(senderAllowed({ id: ext.id, url: "https://evil.example/", tab: { url: "https://evil.example/" } }, true, ext)).toBe(false);
    expect(senderAllowed({ id: ext.id, url: optionsUrl, tab: { url: optionsUrl } }, true, ext)).toBe(false);
  });
  it("refuse une autre extension", () => {
    expect(senderAllowed({ id: "autre", url: optionsUrl }, false, ext)).toBe(false);
  });
});

describe("senderKind : qui parle au service worker", () => {
  it("pages de l'extension, onglet Vinted, site Selio (cadre principal)", () => {
    expect(senderKind({ id: ext.id, url: optionsUrl, tab: { url: optionsUrl } }, selio)).toBe("extension");
    expect(senderKind({ id: ext.id, url: vinted, frameId: 0, tab: { url: vinted } }, selio)).toBe("vinted");
    expect(senderKind({ id: ext.id, url: site, origin: "https://seliovprod.netlify.app", frameId: 0, tab: { url: site } }, selio)).toBe("selio");
    expect(senderKind({ id: ext.id, url: "http://localhost:5173/app", frameId: 0, tab: { url: "http://localhost:5173/app" } }, selio)).toBe("selio");
  });

  it("un autre site, un cadre, une page Vinted ou une imitation de domaine ne passent jamais pour le site Selio", () => {
    for (const url of ["https://evil.example/app", "https://seliovprod.netlify.app.evil.example/app", "https://evil-seliovprod.netlify.app/", "http://seliovprod.netlify.app/app", "https://seliovprod.netlify.app:8443/app", "https://user:pw@seliovprod.netlify.app/app"]) {
      expect(senderKind({ id: ext.id, url, frameId: 0, tab: { url } }, selio), url).toBeNull();
    }
    // Cadre (iframe) du site Selio dans une autre page, ou cadre d'un autre site dans Selio : refusés.
    expect(senderKind({ id: ext.id, url: site, frameId: 3, tab: { url: site } }, selio)).toBeNull();
    expect(senderKind({ id: ext.id, url: site, frameId: 0, tab: { url: "https://evil.example/" } }, selio)).toBeNull();
    // Origine déclarée par le navigateur différente de l'adresse : refusé.
    expect(senderKind({ id: ext.id, url: site, origin: "https://evil.example", frameId: 0, tab: { url: site } }, selio)).toBeNull();
    // Le script Vinted n'est jamais « selio », même si le manifeste était mal écrit.
    expect(senderKind({ id: ext.id, url: vinted, frameId: 0, tab: { url: vinted } }, { ...ext, selioPatterns: ["https://www.vinted.fr/*"] })).toBe("vinted");
    // Sans onglet (autre contexte), ou sans adresse : refusé.
    expect(senderKind({ id: ext.id, url: site }, selio)).toBeNull();
    expect(senderKind({ id: ext.id }, selio)).toBeNull();
    expect(senderKind({ id: "autre", url: site, frameId: 0, tab: { url: site } }, selio)).toBeNull();
  });

  it("motifs : https au port par défaut seulement, http seulement pour localhost", () => {
    expect(urlMatchesPattern("https://seliovprod.netlify.app/x", "https://seliovprod.netlify.app/*")).toBe(true);
    expect(urlMatchesPattern("https://seliovprod.netlify.app:444/x", "https://seliovprod.netlify.app/*")).toBe(false);
    expect(urlMatchesPattern("http://localhost:5173/", "http://localhost/*")).toBe(true);
    expect(urlMatchesPattern("http://intranet/", "http://intranet/*")).toBe(false);
    expect(urlMatchesPattern("https://a.example/", "https://*/*")).toBe(false);
    expect(selioPatternsOf({ content_scripts: [{ matches: ["https://www.vinted.fr/*"], js: ["content.js"] }, { matches: ["https://s.example/*"], js: ["selio-site.js"] }] })).toEqual(["https://s.example/*"]);
  });

  it("adresse d'API : celle du site ou une origine déclarée au build, jamais une adresse libre", () => {
    expect(apiBaseAllowed("https://seliovprod.netlify.app", site, [])).toBe(true);
    expect(apiBaseAllowed("https://api.selio.fr", site, ["https://api.selio.fr/*"])).toBe(true);
    expect(apiBaseAllowed("https://evil.example", site, ["https://api.selio.fr/*"])).toBe(false);
    expect(apiBaseAllowed("http://127.0.0.1:8787", "http://localhost:5173/app", ["http://127.0.0.1/*"])).toBe(true);
    expect(apiBaseAllowed("https://seliovprod.netlify.app?x=1", site, [])).toBe(false);
  });

  it("messages de la page du site : formats stricts (jeton au bon format seulement)", () => {
    expect(fromSelioPage.safeParse({ source: "selio-app", type: "ping" }).success).toBe(true);
    expect(fromSelioPage.safeParse({ source: "selio-app", type: "pair", requestId: "abcdef12", token: "slx_abcd.0123456789abcdefABCDEF", apiBaseUrl: "https://seliovprod.netlify.app" }).success).toBe(true);
    expect(fromSelioPage.safeParse({ source: "selio-app", type: "pair", requestId: "abcdef12", token: "slx_abcd.0123456789abcdefABCDEF", apiBaseUrl: "javascript:alert(1)" }).success).toBe(false);
    expect(fromSelioPage.safeParse({ source: "autre", type: "ping" }).success).toBe(false);
    expect(fromSelioPage.safeParse({ source: "selio-app", type: "capture" }).success).toBe(false);
  });
});
