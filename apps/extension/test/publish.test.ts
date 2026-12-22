import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { botPageCheck, deleteListing, publishListing, type AutoEnv } from "../src/content/auto";
import { autoTargetAllowed, autoTick, type AutoDeps } from "../src/background/auto";
import type { ToContent } from "../src/shared/messages";

/**
 * Publication automatique sur une page « Vendre » SYNTHÉTIQUE (la structure réelle de Vinted reste à vérifier avec
 * « Vérifier cette page ») : photos déposées, champs remplis, listes choisies, « Ajouter », référence relevée.
 */
const SELL_URL = "https://www.vinted.fr/items/new";
const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2w==";
const SELL_PAGE = readFileSync(new URL("./fixtures/vinted-sell-page.real-structure.html", import.meta.url), "utf8");

function page(url: string, html: string): { win: Window; env: AutoEnv } {
  const win = new Window({ url });
  win.document.write(html);
  // Pas de réseau en test, sauf quand un test simule l'API de Vinted.
  (win as unknown as { fetch: unknown }).fetch = async () => { throw new Error("hors ligne"); };
  let t = 0;
  const env: AutoEnv = { doc: win.document as unknown as Document, url: () => win.location.href, wait: async (ms) => { t += ms; await new Promise((r) => setTimeout(r, 0)); }, now: () => t };
  return { win, env };
}

const LISTING = { title: "Jean Levi's 501", description: "Très bon état.", priceCents: 2500, brand: "Levi's", size: "M", condition: "Très bon état", category: "Femmes", colors: [], photos: [PHOTO, PHOTO] };

describe("publication sur la page « Vendre »", () => {
  it("vraie structure : photos, titre, description, catégorie (recherchée par le titre), « Pour qui ? », marque, état, couleur, prix, « Ajouter »", async () => {
    const { win, env } = page(SELL_URL, SELL_PAGE);
    const doc = win.document as unknown as Document;
    const chosen: string[] = [];
    let photosSent = 0;
    // happy-dom ne garde pas `input.files` ; Chrome, si : on vérifie que le champ des photos reçoit l'événement « change ».
    doc.querySelector('[data-testid="add-photos-input"]')!.addEventListener("change", () => { photosSent++; });
    // Listes de Vinted simulées : à l'ouverture, une recherche et des cellules d'options sous le champ.
    const list = doc.querySelector("#details")!;
    const openList = (input: Element, options: string[], withSearch: boolean, after?: () => void) => input.addEventListener("click", () => {
      const li = input.closest("li")!;
      li.querySelector(".opts")?.remove();
      const box = doc.createElement("div");
      box.className = "opts";
      if (withSearch) { const s = doc.createElement("input"); s.setAttribute("placeholder", "Rechercher une catégorie"); box.appendChild(s); }
      for (const o of options) {
        const cell = doc.createElement("div");
        cell.className = "web_ui__Cell__cell";
        cell.setAttribute("role", "button");
        cell.textContent = o;
        cell.addEventListener("click", () => { chosen.push(o); (input as HTMLInputElement).value = o; box.remove(); after?.(); });
        box.appendChild(cell);
      }
      li.appendChild(box);
    });
    // Catégorie choisie : Vinted fait apparaître « Pour qui ? » et « État ».
    openList(doc.querySelector("#category")!, ["Jeans droits", "Jeans skinny"], true, () => {
      for (const [id, testid, opts] of [["accessory_department", "category-accessory_department-single-list-input", ["Femmes", "Hommes"]], ["condition", "category-condition-single-list-input", ["Neuf avec étiquette", "Très bon état", "Bon état"]]] as const) {
        const li = doc.createElement("li");
        li.innerHTML = `<div class="m4PZBq_input-dropdown"><input data-testid="${testid}" id="${id}" readonly value="" name="${id}"></div>`;
        list.appendChild(li);
        openList(li.querySelector("input")!, [...opts], false);
      }
    });
    openList(doc.querySelector("#brand")!, ["Levi's", "Levi's Vintage"], true);
    openList(doc.querySelector("#color")!, ["Bleu", "Noir"], false);
    doc.querySelector('[data-testid="upload-form-save-button"]')!.addEventListener("click", () => win.history.pushState({}, "", "/items/9876543-jean-levis-501"));
    const res = await publishListing(env, { ...LISTING, title: "Jean Levi's 501 droit", category: "Femmes", colors: ["Bleu"] }, 5_000);
    expect(res).toEqual({ ok: true, code: "ok", publishedRef: "9876543" });
    expect(photosSent).toBe(1);
    expect((doc.querySelector("#title") as unknown as HTMLInputElement).value).toBe("Jean Levi's 501 droit");
    expect((doc.querySelector("#description") as unknown as HTMLTextAreaElement).value).toBe("Très bon état.");
    expect((doc.querySelector("#price") as unknown as HTMLInputElement).value).toBe("25");
    expect(chosen).toEqual(["Jeans droits", "Femmes", "Levi's", "Très bon état", "Bleu"]);
    // La barre de recherche de l'en-tête n'est jamais touchée.
    expect((doc.querySelector("#search_text") as unknown as HTMLInputElement).value).toBe("");
  });

  it("formulaire non reconnu ou toujours affiché après « Ajouter » : rendu au vendeur, rien n'est refait", async () => {
    expect(await publishListing(page(SELL_URL, "<html><body><p>Rien</p></body></html>").env, LISTING, 2_000)).toMatchObject({ ok: false, code: "selector_missing", handOver: true });
    const stuck = page(SELL_URL, SELL_PAGE);
    // « Ajouter » ne mène nulle part (champ obligatoire manquant) : rendu au vendeur.
    expect(await publishListing(stuck.env, LISTING, 3_000)).toMatchObject({ ok: false, code: "selector_missing", sideEffects: "unknown", handOver: true });
    expect(await publishListing(page("https://www.vinted.fr/items/123", SELL_PAGE).env, LISTING, 2_000)).toMatchObject({ ok: false, code: "selector_missing", sideEffects: "none" });
  });

  it("« Vérifier cette page » contrôle la page « Vendre »", () => {
    const r = botPageCheck(page(SELL_URL, SELL_PAGE).env);
    expect(r.page).toBe("sell");
    // En-tête réel (bouton du menu du compte) : compte connecté reconnu ; « État » n'apparaît qu'après la catégorie.
    expect(r.checks.filter((c) => !c.ok).map((c) => c.label)).toEqual(["Liste « État » trouvée (après la catégorie)"]);
    expect(r.checks.map((c) => c.label)).toEqual(expect.arrayContaining(["Champ des photos trouvé", "Liste « Catégorie » trouvée", "Bouton « Ajouter » trouvé"]));
    // « État » n'apparaît qu'après le choix de la catégorie : signalé comme tel.
  });
});

describe("suppression de l'ancienne annonce (republication)", () => {
  it("« Supprimer » puis confirmation : réussi quand la page quitte l'annonce", async () => {
    const { win, env } = page("https://www.vinted.fr/items/555", `<html><body><button data-testid="item-delete-button">Supprimer</button><div role="dialog"><button>Annuler</button><button id="ok">Supprimer</button></div></body></html>`);
    win.document.querySelector("#ok")!.addEventListener("click", () => win.history.pushState({}, "", "/member/1"));
    expect(await deleteListing(env, 3_000)).toEqual({ ok: true, code: "ok" });
    expect(await deleteListing(page("https://www.vinted.fr/items/555", "<html><body></body></html>").env, 2_000)).toMatchObject({ ok: false, code: "selector_missing", sideEffects: "none" });
  });
});

describe("service worker : publication décidée par le serveur", () => {
  it("photos téléchargées, onglet « Vendre », compte rendu avec la référence ; adresse refusée hors /items/new", async () => {
    const asked: ToContent[] = [];
    const reports: unknown[] = [];
    const deps: AutoDeps = {
      deviceId: "dev-0123456789abcdef",
      api: (async (method: string, path: string, body?: unknown) => {
        if (method === "GET") return { action: "publish", jobId: "11111111-1111-4111-8111-111111111111", sellUrl: SELL_URL, listing: { itemId: "22222222-2222-4222-8222-222222222222", title: "Jean", description: "", priceCents: 2500, brand: null, size: null, condition: null, category: null, colors: [], photoUrls: ["/api/uploads/object?key=a.jpg", PHOTO] }, member: { memberId: null, handle: null }, retryInMinutes: 3 };
        reports.push(body);
        return {};
      }) as AutoDeps["api"],
      openTab: async () => 7,
      navigate: async () => true,
      ask: (async (_tab: number, msg: ToContent) => { asked.push(msg); return { ok: true, code: "ok", publishedRef: "42" }; }) as AutoDeps["ask"],
      closeTab: async () => {},
      fetchPhoto: async () => PHOTO,
      schedule: () => {},
      now: () => 0,
    };
    expect(await autoTick(deps)).toEqual({ kind: "publish", code: "ok" });
    expect(asked[0]).toMatchObject({ type: "autoPublish", listing: { title: "Jean", photos: [PHOTO, PHOTO] } });
    expect(reports[0]).toMatchObject({ code: "ok", publishedRef: "42" });
    expect(autoTargetAllowed(SELL_URL, "sell")).toBe(true);
    expect(autoTargetAllowed("https://www.vinted.fr/items/new?x=1", "sell")).toBe(false);
    expect(autoTargetAllowed("https://evil.example.com/items/new", "sell")).toBe(false);
  });
});

describe("compte connecté : pseudo lu dans le menu du compte (vraie structure de l'en-tête)", () => {
  it("menu ouvert le temps de lire le profil, puis refermé ; comparé au compte attendu", async () => {
    const { win, env } = page("https://www.vinted.fr/inbox", `<html><body><header><button type="button" id="user-menu-button" data-testid="user-menu-button">Avatar</button></header><main></main></body></html>`);
    const doc = win.document as unknown as Document;
    let clicks = 0;
    doc.querySelector("#user-menu-button")!.addEventListener("click", () => {
      clicks++;
      const open = doc.querySelector("#user-menu");
      if (open) { open.remove(); return; }
      const menu = doc.createElement("div");
      menu.id = "user-menu";
      menu.innerHTML = '<a href="/member/424242-vendeuse_lea">Mon profil</a>';
      doc.querySelector("header")!.appendChild(menu);
    });
    const { revealMember, memberCheck } = await import("../src/content/auto");
    const shown = await revealMember(env);
    expect(shown).toMatchObject({ state: "logged_in", memberId: "424242" });
    expect(clicks).toBe(2);
    expect(doc.querySelector("#user-menu")).toBeNull();
    expect(memberCheck(env, { memberId: "424242", handle: null }, shown)).toBeNull();
    expect(memberCheck(env, { memberId: "777", handle: null }, shown)).toMatchObject({ code: "wrong_account" });
  });
});
