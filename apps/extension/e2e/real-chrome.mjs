/* global chrome */
/**
 * Essai de bout en bout : la VRAIE extension construite (dist/), dans un VRAI Chrome, pilotée par une fausse API Selio, sur un
 * faux Vinted qui imite ses adresses et son nouveau formulaire (listes en boutons, menu détaché). Ce Chrome n'a AUCUN accès à
 * Internet : toutes les adresses Vinted mènent au faux serveur local, les autres nulle part.
 * À lancer avant toute nouvelle version : pnpm build && node e2e/real-chrome.mjs
 * Limite : le vrai Vinted peut répondre autrement ; cet essai prouve l'extension, pas Vinted.
 */
import http from "node:http";
import https from "node:https";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";

// Playwright n'est pas une dépendance du projet : celui de la machine est utilisé.
const { chromium } = createRequire(import.meta.url)("playwright");
const EXT = path.join(import.meta.dirname, "..", "dist");
const CONN = "11111111-1111-4111-8111-111111111111", UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const JPG = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=", "base64");
const member = { memberId: "77", handle: "nexora" };

/** État du faux Vinted, remis à neuf à chaque scénario. */
const fresh = () => ({ calls: [], api: { publish: 200, price: 200, del: 200, offer: 200 }, captcha: false, form: {}, nextId: 9001, items: { 555: { id: 555, title: "Pull Carhartt", description: "Chaud", price: { amount: "30.0", currency_code: "EUR" }, catalog_id: 1812, brand_id: 362, brand_dto: { id: 362, title: "Carhartt" }, size_id: 208, status_id: 3, color1_id: 1, package_size_id: 2, photos: [{ id: 11, orientation: 0 }] } } });
let V = fresh();
let queue = [], reports = [];

const FORM = (edit) => `<main><form onsubmit="return false">
<input type="file" data-testid="add-photos-input" multiple><input data-testid="title--input" name="title"><textarea name="description"></textarea><div id="fields"></div>
<input data-testid="price-input--input" name="price" value="${edit ? "30" : ""}">
<label><input type="radio" name="p" data-testid="package_type_selector_1--input">Petit</label><label><input type="radio" name="p" data-testid="package_type_selector_2--input">Moyen</label></form>
<button type="button" data-testid="upload-form-save-button">Ajouter</button></main><script>
const picked={};
const list=(id,opts,search)=>{const b=document.createElement("button");b.type="button";b.dataset.testid=id;b.setAttribute("aria-haspopup","menu");b.setAttribute("aria-expanded","false");b.innerHTML='<span data-testid="'+id+'--value" data-placeholder>Choisir</span>';
 b.addEventListener("pointerdown",()=>{const o=document.querySelector("[data-radix-menu-content]");if(o){o.remove();b.setAttribute("aria-expanded","false");return}
  b.setAttribute("aria-expanded","true");const m=document.createElement("div");m.setAttribute("data-radix-menu-content","");m.dataset.state="open";if(search)m.innerHTML='<input placeholder="Rechercher">';
  for(const [k,v,t] of opts){const e=document.createElement("div");e.setAttribute(k,v);e.setAttribute("role","radio");e.textContent=t;e.onclick=()=>{picked[id]=v;const s=b.firstChild;s.removeAttribute("data-placeholder");s.textContent=t;b.setAttribute("aria-expanded","false");m.remove()};m.append(e)}document.body.append(m)});document.querySelector("#fields").append(b)};
list("catalog-select-dropdown-input",[["id","catalog-search-9-result","Pulls Femmes"],["id","catalog-search-1812-result","Pulls Hommes"]],1);
list("brand-select-dropdown-input",[["id","brand-1","Carhartt WIP"],["id","brand-362","Carhartt"]],1);
list("category-size-single-grid-input",[["data-testid","size-group-1-grid-option-207","S"],["data-testid","size-group-1-grid-option-208","M"]]);
list("category-condition-single-list-input",[["data-testid","condition-2","Très bon état"],["data-testid","condition-3","Bon état"]]);
list("color-select-dropdown-input",[["id","color-1","Noir"],["id","color-2","Blanc"]]);
document.querySelector('[data-testid="upload-form-save-button"]').onclick=async()=>{await fetch("/__form",{method:"POST",body:JSON.stringify({edit:${edit},picked,title:document.querySelector('[name=title]').value,price:document.querySelector('[name=price]').value,photos:document.querySelector('input[type=file]').files.length,parcel:document.querySelector('input[type=radio]:checked')?.dataset.testid??null})});history.pushState({},"",${edit ? '"/items/555"' : '"/member/77-nexora"'});document.querySelector("main").innerHTML="Fait"}
</script>`;
const html = (body) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Vinted</title></head><body><header>Faux Vinted <button id="user-menu-button" data-testid="user-menu-button">Compte</button></header>${body}</body></html>`;

async function vinted(route) {
  const q = route.request(), u = new URL(q.url()), m = q.method(), p = u.pathname;
  const cors = { "access-control-allow-origin": "https://www.vinted.fr", "access-control-allow-credentials": "true", "access-control-allow-headers": "accept,content-type,locale,platform,x-csrf-token,x-anon-id,x-next-app", "access-control-allow-methods": "GET,POST,PUT" };
  const json = (body, status = 200) => route.fulfill({ status, headers: cors, contentType: "application/json", body: JSON.stringify(body) });
  if (m === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
  if (m !== "GET") V.calls.push(`${m} ${u.hostname.startsWith("api.") ? "api:" : ""}${p}`);
  const conv = { id: UUID, core_id_deprecated: 123, transaction_id: 7001, opposite_users: [{ data: { id: 5, login_name: "lea" } }], data: { items: [{ inventory_item_id: 555, title: "Pull" }] }, messages: [{ created_at: "2026-12-23T10:00:00Z", sender_id: 5, data: { entity_type: "offer_request_message", entity: { offer_request_id: 321, user_id: 5, price: { amount: "20.0", currency_code: "EUR" } } } }, { created_at: "2026-12-23T09:00:00Z", sender_id: 5, data: { entity_type: "message", entity: { body: "Dispo ?", user_id: 5 } } }] };
  const write = (status, done) => { if (V.captcha) return route.fulfill({ status: 403, headers: cors, contentType: "application/json", body: '{"url":"https://geo.captcha-delivery.com/captcha"}' }); return status < 300 ? done() : json({ code: 99 }, status); };
  if (p === "/api/v2/users/current") return json({ user: { id: 77, login: "nexora" } });
  // Comme le vrai Vinted : la liste ne donne que l'uuid (aucun numéro), les notifications ne vivent que sur api.vinted.fr.
  if (p === "/messaging/main/inbox") return V.api.inboxStatus ? json({ code: 100 }, V.api.inboxStatus) : json({ conversations: [
    { id: "11111111-2222-4333-8444-555555555555", conversation_type: "system", is_unread_by_current_user: true, opposite_users: [{ type: "system" }], data: {}, last_message: { created_at: "2026-12-24T07:00:00Z" } },
    { id: UUID, conversation_type: "inquiry", is_unread_by_current_user: true, opposite_users: [{ type: "member", data: { id: 5, login_name: "lea" } }], data: { inventory_items: [{ id: 555, title: "Pull" }] }, last_message: { created_at: "2026-12-23T10:00:00Z" } },
  ], pagination: { has_next: false } });
  if (p === "/messaging/main/conversations/123" || p === `/messaging/main/conversations/${UUID}`) return json(conv);
  if (p === "/messaging/main/inquiries") return write(200, () => { V.opened = q.postDataJSON(); return json({ conversation_id: UUID }); });
  if (p.startsWith("/inbox-notifications/")) return !u.hostname.startsWith("api.") ? json({}, 404) : json({ notifications: [{ entry_type: 20, body: "faustina a ajouté ton article à ses favoris", link: "/member/5?user_id=5", subject_id: 555, updated_at: "2026-12-23T10:00:00Z" }] });
  if (p.endsWith("/replies")) { V.reply = q.postDataJSON().content; return json({}); }
  if (p.includes("/offer_requests/") || p.endsWith("/offers")) return write(V.api.offer, () => json({}));
  if (p === "/api/v2/item_upload/catalogs") return json({ catalogs: [{ id: 5, title: "Hommes", catalogs: [{ id: 1812, title: "Pulls", catalogs: [] }] }] });
  if (p === "/api/v2/photos") return json({ id: V.nextId++ });
  if (p === "/api/v2/item_upload/items" && m === "POST") return write(V.api.publish, () => { const i = q.postDataJSON().item, id = V.nextId++; V.items[id] = { ...i, id }; return json({ item: { id } }); });
  let r = /^\/api\/v2\/item_upload\/items\/(\d+)$/.exec(p);
  if (r && m === "PUT") return write(V.api.price, () => { V.items[r[1]].price = { amount: String(q.postDataJSON().item.price), currency_code: "EUR" }; return json({}); });
  if (r) return V.items[r[1]] ? json({ item: V.items[r[1]] }) : json({}, 404);
  r = /^\/api\/v2\/items\/(\d+)\/delete$/.exec(p);
  if (r) return write(V.api.del, () => { delete V.items[r[1]]; return json({}); });
  if (p.includes("/wardrobe/")) return json({ items: Object.values(V.items).sort((a, b) => b.id - a.id), pagination: { total_pages: 1 } });
  if (p === "/__form") { V.form = q.postDataJSON(); if (V.form.edit) V.items[555].price.amount = V.form.price.replace(",", "."); else V.items[V.nextId] = { id: V.nextId++, title: V.form.title }; return json({}); }
  if (p.startsWith("/api/") || u.hostname.startsWith("api.")) return json({}, 404);
  if (p === "/inbox/123") return route.fulfill({ status: 200, contentType: "text/html", body: html(`<script>history.replaceState({},"","/inbox/${UUID}")</script><main>Conversation</main>`) });
  if (/^\/items\/(new|\d+\/edit)$/.test(p)) return route.fulfill({ contentType: "text/html", body: html(FORM(p !== "/items/new")) });
  return route.fulfill({ contentType: "text/html", body: html(p.startsWith("/member/") ? `<main style="display:flex;gap:16px;padding:24px">${[[555, "Pull Carhartt"], [556, "Jean Levis"]].map(([id, t]) => `<div data-testid="product-item-id-${id}" style="width:230px"><a href="/items/${id}-x" title="${t}, 30,00 €"><div style="height:300px;background:#ccd"></div></a><p>${t}</p></div>`).join("")}</main>` : p.startsWith("/items/") ? `<main><button data-testid="item-delete-button" onclick="fetch('/api/v2/__clicked',{method:'POST'});history.pushState({},'','/member/77')">Supprimer</button></main>` : "<main></main>") });
}

const base = { jobId: "22222222-2222-4222-8222-222222222222", member, retryInMinutes: 0.5 };
const listing = { itemId: "33333333-3333-4333-8333-333333333333", title: "Pull Carhartt", description: "Chaud", priceCents: 2500, brand: "Carhartt", size: "M", condition: "Bon état", category: "Hommes", colors: ["Noir"], photoUrls: ["/photo.jpg", "/photo.jpg"] };
const publish = (extra = {}) => ({ ...base, action: "publish", sellUrl: "https://www.vinted.fr/items/new", listing: { ...listing, ...extra } });
const price = { ...base, action: "edit_price", editUrl: "https://www.vinted.fr/items/555/edit", priceCents: 2500 };
const send = (offer) => ({ ...base, action: "send", conversationUrl: "https://www.vinted.fr/inbox/123", text: "Faites l'offre", ...(offer ? { offer } : {}) });
const accept = { kind: "accept", cents: 2000, text: "Offre acceptée" };
const has = (c) => V.calls.includes(c);
const SCENARIOS = [
  ["Messages : lecture (liste en uuid, comme le vrai Vinted)", { ...base, action: "sync_inbox", inboxUrl: "https://www.vinted.fr/inbox", maxConversations: 5 }, {}, (r) => r.code === "ok" && r.inbox.listSource === "api" && r.inbox.conversations[0]?.ref === "123" && r.inbox.conversations[0].messages.length === 2],
  ["Messages : lecture refusée par Vinted, code rendu", { ...base, action: "sync_inbox", inboxUrl: "https://www.vinted.fr/inbox", maxConversations: 5 }, { inboxStatus: 401 }, (r) => r.code === "error" && r.vintedStatus === 401],
  ["Favoris : lus pendant la synchronisation", { ...base, action: "sync_inbox", inboxUrl: "https://www.vinted.fr/inbox", maxConversations: 1, readFavorites: true }, {}, (r) => r.code === "ok" && r.favorites?.[0]?.buyerHandle === "faustina" && r.favorites[0].itemExternalRef === "555"],
  ["Favoris : conversation ouverte et message envoyé", { ...base, action: "first_message", inboxUrl: "https://www.vinted.fr/inbox", receiverId: "5", itemRef: "555", text: "Bonjour Faustina" }, {}, (r) => r.code === "ok" && V.opened?.receiver_id === "5" && V.reply === "Bonjour Faustina"],
  ["Messages : réponse", send(), {}, (r) => r.code === "ok" && V.reply === "Faites l'offre"],
  ["Offre : acceptée puis annoncée", send(accept), {}, (r) => r.code === "ok" && r.offerDone === true && has("PUT /api/v2/transactions/7001/offer_requests/321/accept") && V.reply === "Offre acceptée"],
  ["Offre : contre-offre", send({ kind: "counter", cents: 2500, text: "Je vous envoie une offre" }), {}, (r) => r.code === "ok" && has("POST /api/v2/transactions/7001/offers")],
  ["Offre : refusée par Vinted, message simple", send(accept), { offer: 422 }, (r) => r.code === "ok" && !r.offerDone && V.reply === "Faites l'offre"],
  ["Prix : par l'API", price, {}, (r) => r.code === "ok" && Number(V.items[555].price.amount) === 25 && !V.form.edit],
  ["Prix : API refusée, par le formulaire", price, { price: 422 }, (r) => r.code === "ok" && V.form.edit && Number(V.items[555].price.amount) === 25],
  ["Republication : par l'API", publish({ sourceRef: "555" }), {}, (r) => r.code === "ok" && V.items[r.publishedRef]?.catalog_id === 1812 && V.items[r.publishedRef].assigned_photos.length === 2 && !V.form.title],
  ["Republication : API refusée, nouveau formulaire", publish({ sourceRef: "555" }), { publish: 422 }, (r) => r.code === "ok" && Boolean(V.items[r.publishedRef]) && V.form.photos === 2 && V.form.picked["catalog-select-dropdown-input"] === "catalog-search-1812-result" && V.form.picked["category-size-single-grid-input"].endsWith("-208") && V.form.parcel === "package_type_selector_2--input"],
  ["Suppression : par l'API", { ...base, action: "delete_listing", itemUrl: "https://www.vinted.fr/items/555" }, {}, (r) => r.code === "ok" && !V.items[555]],
  ["Suppression : API refusée, par le bouton", { ...base, action: "delete_listing", itemUrl: "https://www.vinted.fr/items/555" }, { del: 422 }, (r) => r.code === "ok" && has("POST /api/v2/__clicked")],
  ["Captcha : arrêt, rien de publié", publish({ sourceRef: "555" }), { captcha: true }, (r) => r.code === "captcha" && Object.keys(V.items).length === 1 && !V.form.title],
];

/** Certificat jetable du faux Vinted (https). */
function certificate() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "faux-vinted-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${dir}/k.pem`, "-out", `${dir}/c.pem`, "-days", "1", "-subj", "/CN=www.vinted.fr"], { stdio: "ignore" });
  const out = { key: fs.readFileSync(`${dir}/k.pem`), cert: fs.readFileSync(`${dir}/c.pem`) };
  fs.rmSync(dir, { recursive: true });
  return out;
}
const fakeVinted = https.createServer(certificate(), (q, s) => {
  const c = []; q.on("data", (d) => c.push(d)); q.on("end", () => {
    const body = Buffer.concat(c).toString("utf8");
    void vinted({
      request: () => ({ url: () => `https://${q.headers.host}${q.url}`, method: () => q.method, postDataJSON: () => JSON.parse(body) }),
      fulfill: ({ status = 200, headers = {}, contentType, body: out = "" }) => { s.writeHead(status, { ...headers, ...(contentType ? { "content-type": contentType } : {}) }); s.end(out); },
    }).catch((e) => { console.error("faux Vinted :", e.message); s.writeHead(500); s.end(); });
  });
});

(async () => {
  await new Promise((r) => fakeVinted.listen(0, "127.0.0.1", r));
  const api = http.createServer((q, s) => {
    const c = []; q.on("data", (d) => c.push(d)); q.on("end", () => {
      if (q.url === "/photo.jpg") { s.setHeader("content-type", "image/jpeg"); return s.end(JPG); }
      s.setHeader("content-type", "application/json"); s.setHeader("access-control-allow-origin", "*"); s.setHeader("access-control-allow-headers", "*");
      if (q.url.startsWith("/api/ext/auto/next")) return s.end(JSON.stringify(queue.shift() ?? { action: "wait", reason: "idle", retryInMinutes: 60 }));
      if (q.url.startsWith("/api/ext/auto/report")) reports.push(JSON.parse(Buffer.concat(c).toString()));
      if (q.url.startsWith("/api/ext/auto/state")) return s.end(JSON.stringify({ consentCurrent: true, consentVersion: "v", intervalMinutes: 5, connections: [{ connectionId: CONN, label: "Nexora", enabled: true, pausedReason: null, pausedLabel: null, lastSeenAt: null, lastActionAt: null, cloudActive: false, onThisDevice: true }], automations: [{ key: "favorites", on: false, reason: "Pas synchronisé depuis un moment.", fix: "sync" }, { key: "replies", on: true, reason: null, fix: null }, { key: "negotiation", on: true, reason: null, fix: null }] }));
      if (q.url.includes("/dressing")) return s.end(JSON.stringify([{ externalRef: "555", marginCents: 900, daysInStock: 12, suggestedAction: null, score: 78 }]));
      if (q.url.includes("accounts")) return s.end(JSON.stringify([{ connectionId: CONN, label: "Nexora", handle: member.handle, memberId: member.memberId, usage: "sales", status: "connected" }]));
      s.end(JSON.stringify(q.url.includes("dressing") || q.url.includes("transfers") ? [] : {}));
    });
  }).listen(0, "127.0.0.1");
  await new Promise((r) => api.once("listening", r));
  const origin = `http://127.0.0.1:${api.address().port}`;
  const ctx = await chromium.launchPersistentContext("", { headless: false, args: ["--headless=new", "--no-sandbox", "--no-proxy-server", "--ignore-certificate-errors", `--host-resolver-rules=MAP *.vinted.fr 127.0.0.1:${fakeVinted.address().port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] });
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 15_000 }));
  await sw.evaluate(async ([base, conn, m]) => chrome.storage.local.set({ selio: { apiBaseUrl: base, token: "t".repeat(40), orgId: "o", orgName: "SELIO", siteUrl: base, auto: { enabled: true, connectionId: conn, lastTickAt: null, lastOutcome: null, pausedLabel: null }, vintedAccounts: [{ connectionId: conn, label: "Nexora", handle: m.handle, memberId: m.memberId, usage: "sales", status: "connected" }] } }), [origin, CONN, member]);
  // Au démarrage, l'extension pose son propre réveil (1 min) : on attend qu'il soit posé pour ne pas être écrasé par lui.
  await new Promise((r) => setTimeout(r, 1500));
  let failed = 0;
  // Filtre facultatif, plusieurs débuts de nom séparés par « | » : permet de lancer des groupes en même temps.
  const only = process.argv[2]?.split("|");
  for (const [name, action, set, check] of SCENARIOS) {
    if (only && !only.some((o) => name.startsWith(o))) continue;
    V = fresh(); Object.assign(V.api, set); V.captcha = set.captcha === true;
    queue = [action]; reports = [];
    const t = Date.now();
    await sw.evaluate(() => chrome.alarms.create("selio-auto", { when: Date.now() + 50 }));
    while (reports.length === 0 && Date.now() - t < 75_000) await new Promise((r) => setTimeout(r, 200));
    const r = reports[0]; let ok = false;
    try { ok = Boolean(r && check(r)); } catch { ok = false; }
    if (!ok) failed++;
    console.log(`${ok ? "OK   " : "ÉCHEC"} ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)${ok ? "" : ` ${JSON.stringify(r)?.slice(0, 300)} | ${V.calls.join(", ")} | form ${JSON.stringify(V.form)}`}`);
    await new Promise((r2) => setTimeout(r2, 600));
  }
  // Page jamais recouverte, dock et onglet réservé visibles (captures dans SHOTS, facultatif).
  if (!only || only.includes("Écran")) {
    const page = await ctx.newPage();
    await page.setViewportSize({ width: 1280, height: 760 });
    const shot = (n) => (process.env.SHOTS ? page.screenshot({ path: path.join(process.env.SHOTS, `${n}.png`) }) : null);
    const free = () => page.evaluate(() => { const b = document.querySelector("#user-menu-button").getBoundingClientRect(); return document.elementFromPoint(b.x + 4, b.y + 4)?.id === "user-menu-button"; });
    const visual = async (name, ok) => { if (!ok) failed++; console.log(`${ok ? "OK   " : "ÉCHEC"} ${name}`); };
    await page.goto("https://www.vinted.fr/member/77-nexora"); await page.waitForTimeout(3500); await shot("dock");
    await visual("Écran : dressing cliquable, dock présent", (await free()) && (await page.locator("[data-selio-bar]").count()) === 1);
    await page.mouse.click(1238, 380); await page.waitForTimeout(1500); await shot("bulle");
    await visual("Écran : la bulle passe devant le dock", await page.evaluate(() => { const b = document.querySelector("[data-selio-bar]"); return Number(getComputedStyle(b).zIndex) < 2147483000; })); await page.keyboard.press("Escape");
    await page.goto("https://www.vinted.fr/inbox#selio-fenetre"); await page.waitForTimeout(2000); await shot("onglet");
    await visual("Écran : onglet réservé affiché, page cliquable", (await free()) && (await page.locator("#selio-window-banner").count()) === 1);
  }
  await ctx.close(); api.close(); fakeVinted.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
