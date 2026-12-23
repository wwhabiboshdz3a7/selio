import { describe, expect, it, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";

/**
 * Outils Selio sur Vinted (0.3.0) : content script compilé (dist/content.js) sur des pages SYNTHÉTIQUES, avec un
 * faux `chrome.runtime`. Vérifie le compte relié en un clic, les favoris, les bordereaux, le transfert, le dressing
 * et les icônes d'action ; aucun clic sur un bouton de Vinted, aucun envoi sans clic.
 */
const fixture = (name: string) => readFileSync(new URL(`../../../packages/connectors/src/vinted/fixtures/${name}`, import.meta.url), "utf8");
let script = "";
beforeAll(() => {
  try {
    script = readFileSync(new URL("../dist/content.js", import.meta.url), "utf8");
  } catch {
    script = "";
  }
});

type Reply = (msg: Record<string, unknown>) => unknown;
function boot(url: string, html: string, replies: Record<string, Reply> = {}) {
  const win = new Window({ url });
  // Jamais de réseau en test : le vrai site n'est pas contacté.
  (win as unknown as { fetch: unknown }).fetch = async () => { throw new Error("hors ligne"); };
  win.document.write(html);
  const sent: Record<string, unknown>[] = [];
  const listeners: ((msg: unknown, sender: unknown, respond: (r: unknown) => void) => unknown)[] = [];
  const opened: string[] = [];
  (win as unknown as { open: (u: string) => null }).open = (u: string) => { opened.push(u); return null; };
  const defaults: Record<string, Reply> = {
    status: () => ({ ok: true, data: { paired: true, orgName: "Boutique", siteUrl: "https://seliovprod.netlify.app" } }),
    vintedAccounts: () => ({ ok: true, data: [] }),
    linkVintedAccount: () => ({ ok: true, data: { outcome: "created", account: { connectionId: "c1", label: "ma_boutique", handle: "ma_boutique", memberId: "123456", usage: "sale", status: "connected" } } }),
    transfersPending: () => ({ ok: true, data: [] }),
    dressingInfo: () => ({ ok: true, data: [] }),
    autoSaveListings: () => ({ ok: true, data: { enabled: false, created: 0 } }),
  };
  const chrome = {
    runtime: {
      id: "ext-id",
      lastError: undefined,
      sendMessage: (msg: Record<string, unknown>, cb: (r: unknown) => void) => {
        sent.push(msg);
        const fn = replies[msg.type as string] ?? defaults[msg.type as string];
        cb(fn ? fn(msg) : { ok: true, data: null });
      },
      onMessage: { addListener: (fn: (typeof listeners)[number]) => listeners.push(fn) },
    },
  };
  const shadows: ShadowRoot[] = [];
  const proto = win.HTMLElement.prototype as unknown as { attachShadow: (init: ShadowRootInit) => ShadowRoot };
  const attach = proto.attachShadow;
  proto.attachShadow = function (this: unknown, init: ShadowRootInit) { const r = attach.call(this, init); shadows.push(r); return r; };
  const fn = new Function("window", "document", "chrome", "location", "navigator", "setInterval", "Event", "HTMLElement", "Node", script);
  fn(win, win.document, chrome, win.location, win.navigator, () => 0, win.Event, win.HTMLElement, win.Node);
  const openPanel = () => listeners[0]?.({ type: "openPanel" }, { id: "ext-id" }, () => {});
  const buttons = () => shadows.flatMap((sh) => Array.from(sh.querySelectorAll("button")));
  const text = () => shadows.map((sh) => sh.textContent ?? "").join(" ");
  const byText = (t: string) => buttons().find((b) => b.textContent === t || b.getAttribute("aria-label") === t);
  return { win, sent, opened, openPanel, buttons, text, byText, shadows };
}
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const types = (sent: Record<string, unknown>[]) => sent.map((m) => m.type);

describe("compte Vinted en un clic", () => {
  it("compte connecté non relié : « Relier @pseudo » envoie le pseudo et le numéro lus sur la page, puis « compte relié »", async () => {
    if (!script) return;
    const t = boot("https://www.vinted.fr/member/123456-ma_boutique", fixture("wardrobe-own.v1.html"));
    await tick();
    // Rien n'est demandé tant que le panneau n'est pas ouvert (clic sur l'icône Selio).
    expect(types(t.sent)).not.toContain("vintedAccounts");
    t.openPanel();
    await tick();
    expect(t.text()).toContain("Relier votre compte Vinted");
    t.byText("Relier @ma_boutique")!.click();
    await tick();
    expect(t.sent.find((m) => m.type === "linkVintedAccount")).toEqual({ type: "linkVintedAccount", memberId: "123456", handle: "ma_boutique", host: "www.vinted.fr" });
    expect(t.text()).toContain("C'est fait : compte relié.");
  });

  it("déjà relié : rien n'est demandé", async () => {
    if (!script) return;
    const t = boot("https://www.vinted.fr/member/123456-ma_boutique", fixture("wardrobe-own.v1.html"), { vintedAccounts: () => ({ ok: true, data: [{ connectionId: "c1", label: "Boutique", handle: "ma_boutique", memberId: "123456", usage: "sale", status: "connected" }] }) });
    t.openPanel();
    await tick();
    expect(t.byText("Relier @ma_boutique")).toBeUndefined();
    expect(t.text()).toContain("Compte @ma_boutique relié à Selio");
  });

  it("non connecté à Vinted : « Connectez-vous d'abord à Vinted », aucun appel", async () => {
    if (!script) return;
    const t = boot("https://www.vinted.fr/", fixture("logged-out.v1.html"));
    t.openPanel();
    await tick();
    expect(t.text()).toContain("Connectez-vous d'abord à Vinted");
    expect(types(t.sent)).not.toContain("vintedAccounts");
    expect(types(t.sent)).not.toContain("linkVintedAccount");
  });

  it("structure inconnue : diagnostic de structure seulement (aucun texte de la page)", async () => {
    if (!script) return;
    const t = boot("https://www.vinted.fr/items/123456-veste", fixture("item-page.v1.html"));
    t.openPanel();
    await tick();
    const diag = t.sent.find((m) => m.type === "diagnostic" && (m.report as { pageKind: string }).pageKind === "account");
    expect(diag).toBeTruthy();
    const json = JSON.stringify(diag);
    for (const forbidden of ["Veste", "Levi", "vendeur_demo", "Ignore"]) expect(json).not.toContain(forbidden);
    // Repli : le pseudo se tape à la main et relie le compte (sans numéro de membre).
    const input = t.shadows.map((sh) => sh.querySelector('input[aria-label="Votre pseudo Vinted"]')).find(Boolean) as HTMLInputElement | undefined;
    expect(input).toBeTruthy();
    input!.value = "@ma_boutique";
    t.byText("Relier ce compte")!.click();
    await tick();
    expect(t.sent.find((m) => m.type === "linkVintedAccount")).toEqual({ type: "linkVintedAccount", memberId: null, handle: "ma_boutique", host: "www.vinted.fr" });
  });
});

describe("outils de la page", () => {
  const linked = { vintedAccounts: () => ({ ok: true, data: [{ connectionId: "c1", label: "ma_boutique", handle: "ma_boutique", memberId: "123456", usage: "sale", status: "connected" }] }) };

  it("favoris : « Relancer » passe par le serveur (file de l'automatisation complète), texte à copier sinon", async () => {
    if (!script) return;
    const t = boot("https://www.vinted.fr/notifications", fixture("notifications.v1.html"), { ...linked, favoritesRelance: () => ({ ok: true, data: { status: "no_conversation", message: "Aucune conversation Vinted connue avec ce membre.", text: "Bonjour acheteuse !", scheduledFor: null } }) });
    t.openPanel();
    await tick();
    expect(t.text()).toContain("Messages aux favoris (2)");
    expect(types(t.sent)).not.toContain("favoritesRelance");
    t.byText("Relancer")!.click();
    await tick();
    expect(t.sent.find((m) => m.type === "favoritesRelance")).toEqual({ type: "favoritesRelance", connectionId: "c1", buyerHandle: "acheteuse", buyerMemberId: "42", itemExternalRef: "4242", itemTitle: "Pull en laine" });
    expect(t.text()).toContain("Bonjour acheteuse !");
  });

  it("bordereaux : ventes à expédier lues sur Vinted, bordereaux prêts ouverts d'un clic (pas ceux à commander)", async () => {
    if (!script) return;
    const t = boot("https://www.vinted.fr/my_orders/sold", fixture("orders-sold.v1.html"), linked);
    const asked: string[] = [];
    const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
    (t.win as unknown as { fetch: (u: string) => Promise<unknown> }).fetch = async (u: string) => {
      asked.push(u);
      if (u.includes("/my_orders")) return json({ my_orders: [{ transaction_id: 5001, title: "Veste en jean" }, { transaction_id: 5002, title: "Pull" }], pagination: { total_pages: 1 } });
      if (u.endsWith("/transactions/5001")) return json({ transaction: { shipment: { id: 901 } } });
      if (u.endsWith("/transactions/5002")) return json({ transaction: { shipment: null } });
      if (u.endsWith("/shipments/901/label_url")) return json({ label_url: "https://svc-shipping-labels.s3.eu-central-1.amazonaws.com/l/901.pdf" });
      return { ok: false, status: 404, json: async () => null };
    };
    t.openPanel();
    await tick(4000);
    // Nouvelle adresse essayée d'abord ; absente ici (404) → ancienne adresse.
    expect(asked.filter((u) => !u.includes("/users/current")).slice(0, 2)).toEqual(["https://api.vinted.fr/escrow-orders/api/v2/current-user/escrow-orders?page=1&per_page=20&type=sold&status=in_progress", "https://www.vinted.fr/api/v2/my_orders?type=sold&status=in_progress&per_page=20&page=1"]);
    expect(t.text()).toContain("2 vente(s) à expédier : 1 bordereau(x) prêt(s), 1 à commander sur Vinted");
    expect(t.sent.filter((m) => m.type === "openLabels")).toHaveLength(0);
    t.byText("Imprimer 1 bordereau")!.click();
    await tick();
    expect(t.sent.find((m) => m.type === "openLabels")).toEqual({ type: "openLabels", urls: ["https://svc-shipping-labels.s3.eu-central-1.amazonaws.com/l/901.pdf"] });
  }, 10000);

  it("page « Vendre » : article à transférer proposé, formulaire pré-rempli au clic, aucun bouton de Vinted cliqué", async () => {
    if (!script) return;
    const transfer = { id: "t1", title: "Veste en jean", description: "Très bon état", priceCents: 3500, brand: "Levi's", size: "M", condition: "very_good", photoUrls: ["https://images.example.invalid/1.jpg"], sourceMemberId: "123456" };
    const t = boot("https://www.vinted.fr/items/new", fixture("sell-page.v1.html"), { ...linked, transfersPending: () => ({ ok: true, data: [transfer] }) });
    let submitted = false;
    t.win.document.querySelector("form")!.addEventListener("submit", (e) => { submitted = true; e.preventDefault(); });
    await tick(80);
    // Le panneau s'ouvre seul : un article attend d'être transféré.
    expect(t.text()).toContain("Article à transférer : Veste en jean");
    expect((t.win.document.querySelector('input[name="title"]') as unknown as HTMLInputElement).value).toBe("");
    t.byText("Pré-remplir le formulaire")!.click();
    expect((t.win.document.querySelector('input[name="title"]') as unknown as HTMLInputElement).value).toBe("Veste en jean");
    expect((t.win.document.querySelector('textarea[name="description"]') as unknown as HTMLTextAreaElement).value).toBe("Très bon état");
    expect((t.win.document.querySelector('input[name="price"]') as unknown as HTMLInputElement).value).toBe("35,00");
    expect(submitted).toBe(false);
    t.byText("Marquer comme transféré")!.click();
    await tick();
    expect(t.sent.find((m) => m.type === "transferClose")).toEqual({ type: "transferClose", id: "t1", outcome: "done", targetMemberId: "777" });
  });

  it("dressing intelligent sans clic : compte relié, les cases et le dock apparaissent seuls sur son dressing", async () => {
    if (!script) return;
    const accounts = [{ connectionId: "c1", label: "ma_boutique", handle: "ma_boutique", memberId: "123456", usage: "sale", status: "connected" }];
    const t = boot("https://www.vinted.fr/member/123456-ma_boutique", fixture("wardrobe-own.v1.html"), { linkState: () => ({ ok: true, data: { paired: true, accounts } }) });
    await tick();
    await tick();
    expect(t.win.document.querySelectorAll("[data-selio-bar]")).toHaveLength(1);
    expect(t.win.document.querySelectorAll("[data-selio-card]")).toHaveLength(2);
    expect(types(t.sent)).toContain("dressingInfo");
    // Compte non relié : rien n'apparaît, rien n'est lu.
    const off = boot("https://www.vinted.fr/member/123456-ma_boutique", fixture("wardrobe-own.v1.html"), { linkState: () => ({ ok: true, data: { paired: true, accounts: [] } }) });
    await tick();
    expect(off.win.document.querySelectorAll("[data-selio-bar]")).toHaveLength(0);
    expect(types(off.sent)).not.toContain("dressingInfo");
  });

  it("dressing intelligent : tout seul à l'ouverture, sauvegarde automatique des inconnues, cases à cocher et barre d'actions en bas", async () => {
    if (!script) return;
    let saved = false;
    const t = boot("https://www.vinted.fr/member/123456-ma_boutique", fixture("wardrobe-own.v1.html"), {
      ...linked,
      dressingInfo: () => ({ ok: true, data: [{ externalRef: "4242", itemId: "i1", title: "Pull", marginCents: 1200, daysInStock: 23, daysOnline: 20, score: 55, suggestedAction: "En ligne depuis 20 jours : republiez" }, ...(saved ? [{ externalRef: "999", itemId: "i2", title: "Veste", marginCents: null, daysInStock: 0, daysOnline: 0, score: null, suggestedAction: null }] : [])] }),
      autoSaveListings: () => { saved = true; return { ok: true, data: { enabled: true, created: 1 } }; },
      listingAction: () => ({ ok: true, data: { state: "planned", message: "Republication planifiée.", targetPriceCents: null, scheduledFor: "2026-11-29T00:00:00.000Z", jobId: "j1" } }),
    });
    t.openPanel();
    await tick();
    await tick();
    // Sans clic : les infos Selio s'affichent, l'annonce inconnue (999) est enregistrée automatiquement.
    expect(t.sent.find((m) => m.type === "dressingInfo")).toEqual({ type: "dressingInfo", externalRefs: ["4242", "999"] });
    expect(t.sent.find((m) => m.type === "autoSaveListings")).toMatchObject({ type: "autoSaveListings", connectionId: "c1", listings: [{ externalRef: "999", url: "https://www.vinted.fr/items/999-veste", title: "Veste", priceCents: null }] });
    expect(t.win.document.querySelectorAll("[data-selio-card]")).toHaveLength(2);
    expect(t.text()).toContain("1 enregistrée(s) automatiquement");
    // Score Selio sur la photo des annonces notées (ici 55/100), visible par le vendeur seul.
    expect(t.win.document.querySelectorAll("[data-selio-score]")).toHaveLength(1);
    expect(t.text()).toContain("55");
    // Plus d'icônes sous chaque annonce : une case à cocher, et la barre d'actions en bas de la page.
    expect(t.win.document.querySelectorAll("[data-selio-bar]")).toHaveLength(1);
    const boxes = t.shadows.flatMap((sh) => Array.from(sh.querySelectorAll('input[aria-label="Sélectionner cette annonce"]'))) as HTMLInputElement[];
    expect(boxes).toHaveLength(2);
    // Dock au centre, en carrés : le dressing entier à gauche, les annonces à droite ; cases cachées tant que rien n'est choisi.
    const hosts = Array.from(t.win.document.querySelectorAll("[data-selio-card]")) as unknown as HTMLElement[];
    expect(hosts.every((h) => h.style.display === "none")).toBe(true);
    for (const label of ["Sauver", "Prévues", "Stock auto", "Scores", "Planifier", "Modifier", "Republier", "Transposer"]) expect(t.byText(label), label).toBeTruthy();
    expect(t.byText("Valider (0)")).toBeUndefined();
    // « Republier » : mode sélection (Annuler, Tout, Valider (n)).
    t.byText("Republier")!.click();
    expect(hosts.every((h) => h.style.display === "")).toBe(true);
    expect(t.byText("Valider (0)")!.disabled).toBe(true);
    t.byText("Tout")!.click();
    t.byText("Valider (2)")!.click();
    // Fenêtre « Republier (2) » : seulement les options que Selio exécute (prix, date), rythme humain, aucune retouche photo.
    expect(t.text()).toContain("Republier (2)");
    expect(t.text()).toContain("une annonce à la fois");
    expect(t.text()).not.toMatch(/recadr|retouche/i);
    expect(t.sent.filter((m) => m.type === "listingAction")).toHaveLength(0);
    t.byText("Confirmer")!.click();
    await tick();
    await tick();
    expect(t.sent.filter((m) => m.type === "listingAction")).toEqual([
      { type: "listingAction", externalRef: "4242", action: "republish", percent: 10, runAt: null },
      { type: "listingAction", externalRef: "999", action: "republish", percent: 10, runAt: null },
    ]);
    expect(t.text()).toContain("Republication : 2/2 annonce(s) confiée(s) à Selio");
    // « Annuler » : sortie du mode sélection, sélection vidée, cases cachées.
    t.byText("Annuler")!.click();
    t.byText("Annuler")!.click();
    expect(hosts.every((h) => h.style.display === "none")).toBe(true);
    expect(boxes.every((x) => !x.checked)).toBe(true);
  });

  it("pastille du bouton Selio : rouge sans compte relié, verte quand il l'est (liste locale, aucun appel « vintedAccounts »)", async () => {
    if (!script) return;
    const dot = (t: ReturnType<typeof boot>) => t.shadows.map((sh) => sh.querySelector(".toggle .dot")).find(Boolean)!;
    const red = boot("https://www.vinted.fr/member/123456-ma_boutique", fixture("wardrobe-own.v1.html"), { linkState: () => ({ ok: true, data: { paired: true, accounts: [] } }) });
    await tick();
    expect(dot(red).classList.contains("on")).toBe(false);
    expect(red.text()).not.toContain("Compte Vinted relié");
    expect(red.buttons().find((b) => b.className === "toggle")!.title).toBe("Compte Vinted pas encore relié. Cliquez pour le relier.");
    const green = boot("https://www.vinted.fr/member/123456-ma_boutique", fixture("wardrobe-own.v1.html"), { linkState: () => ({ ok: true, data: { paired: true, accounts: linked.vintedAccounts().data } }) });
    await tick();
    expect(dot(green).classList.contains("on")).toBe(true);
    expect(green.buttons().find((b) => b.className === "toggle")!.title).toBe("Compte Vinted relié à Selio");
    expect(types(green.sent)).not.toContain("vintedAccounts");
  });

  it("sa propre annonce : « Enregistrer les modifications » et « Transposer » envoient les champs lus, après confirmation", async () => {
    if (!script) return;
    const html = fixture("item-page.v1.html").replace("<main>", '<header><nav data-testid="header--user-menu"><a href="/member/12345-vendeur_demo">Profil</a></nav></header><main>');
    const t = boot("https://www.vinted.fr/items/123456-veste", html, { vintedAccounts: () => ({ ok: true, data: [{ connectionId: "c1", label: "vendeur_demo", handle: "vendeur_demo", memberId: "12345", usage: "sale", status: "connected" }, { connectionId: "c2", label: "Laura", handle: "laura_dressing", memberId: "777", usage: "sale", status: "connected" }] }), listingSync: () => ({ ok: true, data: { created: false } }), transferCreate: () => ({ ok: true, data: { existed: false } }) });
    t.openPanel();
    await tick();
    expect(t.text()).toContain("Actions sur votre annonce");
    t.byText("Enregistrer les modifications de l'annonce")!.click();
    t.byText("Confirmer : enregistrer dans le stock Selio")!.click();
    await tick();
    expect(t.sent.find((m) => m.type === "listingSync")).toMatchObject({ listing: { externalRef: "123456", title: "Veste en jean Levi's Trucker", priceCents: 3500, condition: "very_good", connectionId: "c1" } });
    t.byText("Transposer vers un autre compte")!.click();
    await tick();
    // Écran « Vers quel compte ? » : le compte de l'annonce n'est pas proposé.
    expect(t.text()).toContain("Vers quel compte ?");
    const acc = (name: string) => t.buttons().find((b) => b.classList.contains("acc") && (b.textContent ?? "").includes(name));
    expect(acc("vendeur_demo")).toBeFalsy();
    acc("Laura")!.click();
    t.byText("Transposer vers Laura")!.click();
    await tick();
    expect(t.sent.find((m) => m.type === "transferCreate")).toMatchObject({ transfer: { externalRef: "123456", sourceMemberId: "12345", targetConnectionId: "c2", photoUrls: ["https://images.example.invalid/photo-1.jpg", "https://images.example.invalid/photo-2.jpg"] } });
  });

  it("changements de prix rouverts (D97) : « Hausse » et « Baisse » sur sa propre annonce, envoyées après confirmation seulement", async () => {
    if (!script) return;
    const html = fixture("item-page.v1.html").replace("<main>", '<header><nav data-testid="header--user-menu"><a href="/member/12345-vendeur_demo">Profil</a></nav></header><main>');
    const t = boot("https://www.vinted.fr/items/123456-veste", html, { vintedAccounts: () => ({ ok: true, data: [{ connectionId: "c1", label: "vendeur_demo", handle: "vendeur_demo", memberId: "12345", usage: "sale", status: "connected" }] }), listingAction: () => ({ ok: true, data: { state: "planned", message: "Baisse de prix : le prix passera à 31,50 €.", targetPriceCents: 3150 } }) });
    t.openPanel();
    await tick();
    expect(t.byText("Hausse de prix")).toBeTruthy();
    t.byText("Baisse de prix")!.click();
    expect(t.sent.some((m) => m.type === "listingAction")).toBe(false);
    t.byText("Confirmer : Baisse de prix")!.click();
    await tick();
    expect(t.sent.find((m) => m.type === "listingAction")).toMatchObject({ externalRef: "123456", action: "price_down", percent: 10 });
    expect(t.text()).toContain("31,50 €");
  });
});

describe("bordereaux : nouvelle adresse des commandes de Vinted", () => {
  it("lit d'abord api.vinted.fr/escrow-orders, puis my_orders si elle manque", async () => {
    const { fetchLabels } = await import("../src/content/labels");
    const asked: string[] = [];
    const json = (b: unknown) => ({ ok: true, status: 200, json: async () => b });
    const orders = await fetchLabels("https://www.vinted.fr", {
      wait: async () => {},
      fetch: async (u: string) => {
        asked.push(u);
        if (u.includes("/escrow-orders/")) return json({ my_orders: [{ transaction_id: 7, title: "Pull" }], pagination: { current_page: 1, total_pages: 1, total_entries: 1 } });
        if (u.endsWith("/transactions/7")) return json({ transaction: { shipment: { id: 70 } } });
        if (u.endsWith("/shipments/70/label_url")) return json({ label_url: "https://x.backblazeb2.com/l.png" });
        return { ok: false, status: 404, json: async () => null };
      },
    });
    expect(asked[0]).toBe("https://api.vinted.fr/escrow-orders/api/v2/current-user/escrow-orders?page=1&per_page=20&type=sold&status=in_progress");
    expect(orders).toEqual([{ transactionId: "7", title: "Pull", labelUrl: "https://x.backblazeb2.com/l.png" }]);
  });
});

describe("voyants des automatisations", () => {
  it("rouge avec la raison, « Synchroniser » puis vert ; réglage coupé : bouton « Activer »", async () => {
    if (!script) return;
    const light = (key: string, reason: string | null, fix: string | null) => ({ key, on: reason === null, reason, fix });
    let list = [light("favorites", "Pas synchronisé depuis un moment.", "sync"), light("replies", null, null), light("negotiation", "Coupé dans les réglages de Selio.", "setting")];
    const t = boot("https://www.vinted.fr/member/123456-ma_boutique", fixture("wardrobe-own.v1.html"), {
      vintedAccounts: () => ({ ok: true, data: [{ connectionId: "c1", label: "Boutique", handle: "ma_boutique", memberId: "123456", usage: "sale", status: "connected" }] }),
      automations: () => ({ ok: true, data: list }),
      autoSync: () => { list = [light("favorites", null, null), light("replies", null, null), light("negotiation", null, null)]; return { ok: true, data: list }; },
    });
    t.openPanel();
    await tick(80);
    for (const x of ["Messages aux favoris", "Pas synchronisé depuis un moment.", "Négociation automatique", "Coupé dans les réglages"]) expect(t.text()).toContain(x);
    t.byText("Activer")!.click();
    expect(t.sent.at(-1)).toEqual({ type: "openApp", path: "/app/automatisation/negociation" });
    t.byText("Synchroniser les automatisations")!.click();
    await tick();
    expect(t.text()).toContain("Tout est au vert.");
    expect(t.text()).not.toContain("Pas synchronisé");
  });
});
