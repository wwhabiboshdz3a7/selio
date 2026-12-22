import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { deleteListing, editPrice, publishListing, readConversation, sendMessage, type AutoEnv } from "../src/content/auto";
import { parseListingFacts } from "../src/content/listing-api";
import { autoTargetAllowed } from "../src/background/auto";
import { conversationRefFromUrl } from "@selio/connectors/vinted-adapter";

/**
 * Nouveau formulaire de Vinted (listes en boutons, menu détaché) et nouvelles adresses, sur des pages SYNTHÉTIQUES :
 * les attributs sont ceux du site, le comportement est simulé. L'essai sur un vrai compte reste à faire.
 */
type Reply = { status?: number; body?: unknown; text?: string };
type Api = (method: string, path: string, body: string | undefined) => Reply | undefined;

function page(url: string, html: string, api: Api): { win: Window; env: AutoEnv; calls: string[] } {
  const win = new Window({ url });
  win.document.write(html);
  const calls: string[] = [];
  (win as unknown as { fetch: unknown }).fetch = async (u: string, init: { method?: string; body?: string } = {}) => {
    const path = u.replace("https://www.vinted.fr", "").replace("https://api.vinted.fr", "api:");
    calls.push(`${init.method ?? "GET"} ${path}`);
    const r = api(init.method ?? "GET", path, init.body);
    if (!r) throw new Error("hors ligne");
    const status = r.status ?? 200;
    return { ok: status < 300, status, headers: { get: () => "application/json" }, text: async () => r.text ?? JSON.stringify(r.body ?? {}) };
  };
  let t = 0;
  const env: AutoEnv = { doc: win.document as unknown as Document, url: () => win.location.href, wait: async (ms) => { t += ms; await new Promise((r) => setTimeout(r, 0)); }, now: () => t };
  return { win, env, calls };
}

const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2w==";
const ME = { body: { user: { id: 77, login: "bl21ds" } } };
const LISTING = { title: "Pull Carhartt", description: "Bon état.", priceCents: 2500, brand: "Carhartt", size: "M", condition: "Bon état", category: "Hommes", colors: ["Noir"], photos: [PHOTO], sourceRef: "555" };
const SOURCE = { body: { item: { id: 555, title: "Pull Carhartt", price: { amount: "25.0", currency_code: "EUR" }, catalog_id: 1812, brand_id: 362, size_id: 208, status_id: 3, color1_id: 1, package_size_id: 2 } } };

/** Bouton de liste du nouveau formulaire : s'ouvre à `pointerdown` seulement, menu ajouté à la fin de la page. */
function bloom(doc: Document, testid: string, options: [attr: string, value: string, label: string][], picked: string[], search = false) {
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.setAttribute("data-testid", testid);
  btn.setAttribute("aria-haspopup", "menu");
  btn.setAttribute("aria-expanded", "false");
  btn.innerHTML = `<span data-testid="${testid}--value" data-placeholder="">Choisir</span>`;
  btn.addEventListener("pointerdown", () => {
    if (btn.getAttribute("aria-expanded") === "true") { doc.querySelector("[data-radix-menu-content]")?.remove(); btn.setAttribute("aria-expanded", "false"); return; }
    btn.setAttribute("aria-expanded", "true");
    const menu = doc.createElement("div");
    menu.setAttribute("data-radix-menu-content", "");
    menu.setAttribute("data-state", "open");
    if (search) menu.innerHTML = '<input type="text" placeholder="Rechercher">';
    for (const [attr, value, label] of options) {
      const o = doc.createElement("div");
      o.setAttribute(attr, value);
      o.setAttribute("role", "radio");
      o.textContent = label;
      o.addEventListener("click", () => {
        picked.push(value);
        const v = btn.querySelector("span")!;
        v.removeAttribute("data-placeholder");
        v.textContent = label;
        btn.setAttribute("aria-expanded", "false");
        menu.remove();
      });
      menu.appendChild(o);
    }
    doc.body.appendChild(menu);
  });
  doc.querySelector("form")!.appendChild(btn);
}

const FORM = `<html><body><main><form>
  <input type="file" data-testid="add-photos-input" multiple><input data-testid="title--input" name="title"><textarea name="description"></textarea>
  <input data-testid="price-input--input" name="price">
  <input type="radio" name="p" data-testid="package_type_selector_1--input"><input type="radio" name="p" data-testid="package_type_selector_2--input">
</form><button data-testid="upload-form-save-button">Ajouter</button></main></body></html>`;

function sellPage(api: Api) {
  const p = page("https://www.vinted.fr/items/new", FORM, api);
  const doc = p.win.document as unknown as Document;
  const picked: string[] = [];
  bloom(doc, "catalog-select-dropdown-input", [["id", "catalog-search-9-result", "Pulls Femmes"], ["id", "catalog-search-1812-result", "Pulls Hommes"]], picked, true);
  bloom(doc, "brand-select-dropdown-input", [["id", "brand-1", "Carhartt WIP"], ["id", "brand-362", "Carhartt"]], picked, true);
  bloom(doc, "category-size-single-grid-input", [["data-testid", "size-group-1-grid-option-207", "S"], ["data-testid", "size-group-1-grid-option-208", "M"]], picked);
  bloom(doc, "category-condition-single-list-input", [["data-testid", "condition-2", "Très bon état"], ["data-testid", "condition-3", "Bon état"]], picked);
  bloom(doc, "color-select-dropdown-input", [["id", "color-1", "Noir"], ["id", "color-2", "Blanc"]], picked);
  return { ...p, doc, picked };
}

describe("nouveau formulaire « Vendre »", () => {
  it("republication : numéros exacts lus sur l'ancienne annonce, format du colis repris, annonce prouvée par le dressing", async () => {
    let published = false;
    const { win, env, doc, picked } = sellPage((_m, path) => {
      if (path === "/api/v2/users/current") return ME;
      if (path === "/api/v2/item_upload/items/555") return SOURCE;
      if (path === "/api/v2/item_upload/catalogs") return { body: { catalogs: [{ id: 5, title: "Hommes", catalogs: [{ id: 1812, title: "Pulls", catalogs: [] }] }] } };
      if (path.startsWith("/api/v2/wardrobe/77/items")) return { body: { items: [...(published ? [{ id: 9001, title: "Pull Carhartt" }] : []), { id: 555, title: "Pull Carhartt" }] } };
      return undefined;
    });
    doc.querySelector('[data-testid="upload-form-save-button"]')!.addEventListener("click", () => { published = true; win.history.pushState({}, "", "/member/77-bl21ds"); });
    expect(await publishListing(env, LISTING)).toEqual({ ok: true, code: "ok", publishedRef: "9001" });
    expect(picked).toEqual(["catalog-search-1812-result", "brand-362", "size-group-1-grid-option-208", "condition-3", "color-1"]);
    expect((doc.querySelector('[data-testid="package_type_selector_2--input"]') as HTMLInputElement).checked).toBe(true);
  });

  it("formulaire quitté sans que l'annonce apparaisse : jamais annoncé comme réussi (l'ancienne annonce reste)", async () => {
    const { win, env, doc } = sellPage((_m, path) => (path === "/api/v2/users/current" ? ME : path === "/api/v2/item_upload/items/555" ? SOURCE : path.startsWith("/api/v2/wardrobe/") ? { body: { items: [{ id: 555, title: "Pull Carhartt" }] } } : undefined));
    doc.querySelector('[data-testid="upload-form-save-button"]')!.addEventListener("click", () => win.history.pushState({}, "", "/member/77-bl21ds"));
    expect(await publishListing(env, LISTING, 6_000)).toMatchObject({ ok: false, code: "timeout", sideEffects: "unknown" });
  });

  it("catégorie connue mais introuvable dans la liste : signalée, jamais remplacée par une autre", async () => {
    const { env, picked } = sellPage((_m, path) => (path === "/api/v2/users/current" ? ME : path === "/api/v2/item_upload/items/555" ? { body: { item: { id: 555, title: "x", catalog_id: 42 } } } : undefined));
    const r = await publishListing(env, LISTING, 2_000);
    expect(r).toMatchObject({ ok: false, handOver: true, missing: ["catégorie", "format du colis"] });
    expect(picked.some((v) => v.startsWith("catalog"))).toBe(false);
  });

  it("photos encore en cours d'envoi : « Ajouter » n'est jamais cliqué", async () => {
    const { env, doc } = sellPage(() => undefined);
    const loader = doc.createElement("div");
    loader.setAttribute("data-testid", "media-select-grid-item-0-loader");
    doc.body.appendChild(loader);
    let clicks = 0;
    doc.querySelector('[data-testid="upload-form-save-button"]')!.addEventListener("click", () => { clicks++; });
    expect(await publishListing(env, LISTING, 2_000)).toMatchObject({ ok: false, handOver: true });
    expect(clicks).toBe(0);
  });
});

describe("suppression et prix : l'API d'abord, la page ensuite", () => {
  const ITEM = '<html><body><button data-testid="item-delete-button">Supprimer</button></body></html>';
  it("suppression acceptée par l'API : aucun clic dans la page", async () => {
    const { win, env, calls } = page("https://www.vinted.fr/items/555-pull", ITEM, (m, path) => (path === "/api/v2/users/current" ? ME : m === "POST" && path === "/api/v2/items/555/delete" ? {} : undefined));
    let clicks = 0;
    win.document.querySelector("button")!.addEventListener("click", () => { clicks++; });
    expect(await deleteListing(env, 1_000)).toEqual({ ok: true, code: "ok" });
    expect(calls).toContain("POST /api/v2/items/555/delete");
    expect(clicks).toBe(0);
  });

  it("refus simple : le bouton de la page prend le relais ; contrôle de sécurité : arrêt, aucun clic", async () => {
    const run = async (reply: Reply) => {
      const { win, env } = page("https://www.vinted.fr/items/555", ITEM, (m, path) => (path === "/api/v2/users/current" ? ME : m === "POST" ? reply : { status: 500 }));
      let clicks = 0;
      win.document.querySelector("button")!.addEventListener("click", () => { clicks++; win.history.pushState({}, "", "/member/77"); });
      return { result: await deleteListing(env, 1_000), clicks };
    };
    expect(await run({ status: 422 })).toEqual({ result: { ok: true, code: "ok" }, clicks: 1 });
    expect(await run({ status: 403, text: '{"url":"https://geo.captcha-delivery.com/x"}' })).toEqual({ result: { ok: false, code: "captcha", sideEffects: "none" }, clicks: 0 });
    expect(await run({ status: 429 })).toEqual({ result: { ok: false, code: "rate_limited", sideEffects: "none" }, clicks: 0 });
  });

  it("prix : « Enregistrer » activé après la saisie, page restée en place, prix confirmé par Vinted", async () => {
    let saved = false;
    const { win, env } = page("https://www.vinted.fr/items/555/edit", '<html><body><form><input data-testid="price-input--input" value="30"><button type="button" data-testid="upload-form-save-button" disabled>Enregistrer</button></form></body></html>', (_m, path) => (path === "/api/v2/users/current" ? ME : path === "/api/v2/item_upload/items/555" ? { body: { item: { id: 555, price: { amount: saved ? "25.0" : "30.0", currency_code: "EUR" } } } } : undefined));
    const btn = win.document.querySelector("button")! as unknown as HTMLButtonElement;
    win.document.querySelector("input")!.addEventListener("input", () => { btn.disabled = false; });
    btn.addEventListener("click", () => { saved = true; });
    expect(await editPrice(env, 2500, 1_000)).toEqual({ ok: true, code: "ok" });
    saved = false;
    expect(await editPrice(env, 2000, 1_000)).toMatchObject({ ok: false, code: "timeout", sideEffects: "unknown" });
  });

  it("lecture d'une annonce : champs directs ou attributs dynamiques", () => {
    expect(parseListingFacts(JSON.stringify({ item: { id: 1, title: "a", price: "12.5", currency: "EUR", catalog_id: 3, item_attributes: [{ code: "size", ids: [7] }, { code: "condition", ids: [2] }] } }))).toMatchObject({ priceCents: 1250, sizeId: "7", conditionId: "2", colorIds: [] });
    expect(parseListingFacts("<html>")).toBeNull();
  });
});

describe("conversations : adresse en uuid", () => {
  const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const CONV = { body: { id: UUID, core_id_deprecated: 123, opposite_users: [{ data: { id: 5, login_name: "lea" } }], messages: [{ sender_id: 5, data: { entity_type: "message", entity: { body: "Dispo ?" } } }] } };
  it("Vinted redirige le numéro vers l'uuid : conversation lue et réponse envoyée", async () => {
    const { env, calls } = page(`https://www.vinted.fr/inbox/${UUID}`, "<html><body></body></html>", (m, path) => (path === "/api/v2/users/current" ? ME : path === "api:/messaging/main/conversations/123" || path === `api:/messaging/main/conversations/${UUID}` ? CONV : m === "POST" && path.endsWith(`${UUID}/replies`) ? {} : undefined));
    expect(await readConversation(env, "123")).toMatchObject({ ok: true, conversation: { ref: "123", buyerHandle: "lea", messages: [{ body: "Dispo ?" }] } });
    expect(await sendMessage(env, "Oui !")).toEqual({ ok: true, code: "ok" });
    expect(calls.filter((c) => c.startsWith("POST"))).toEqual([`POST api:/messaging/main/conversations/${UUID}/replies`]);
  });
  it("réseau coupé pendant l'envoi : effets inconnus, le message n'est pas renvoyé par la page", async () => {
    const { env } = page(`https://www.vinted.fr/inbox/${UUID}`, "<html><body><form><textarea name='message'></textarea><button>Envoyer</button></form></body></html>", (m, path) => (path === "/api/v2/users/current" ? ME : m === "GET" && path.includes("/conversations/") ? CONV : undefined));
    expect(await sendMessage(env, "Oui !")).toEqual({ ok: false, code: "timeout", sideEffects: "unknown" });
  });
  it("adresses acceptées", () => {
    expect(conversationRefFromUrl(`https://www.vinted.fr/inbox/${UUID}`)).toBe(UUID);
    expect(conversationRefFromUrl("https://www.vinted.fr/inbox/42?x=1")).toBe("42");
    expect(conversationRefFromUrl("https://www.vinted.fr/inbox")).toBeNull();
    expect(autoTargetAllowed(`https://www.vinted.fr/inbox/${UUID}`, "conversation")).toBe(true);
    expect(autoTargetAllowed("https://www.vinted.fr/inbox/nouveau", "conversation")).toBe(false);
  });
});
