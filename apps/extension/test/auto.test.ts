import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { AUTO_ALARM, autoTargetAllowed, autoTick, chromeAutoDeps, type AutoDeps, type ChromeLike } from "../src/background/auto";
import { memberCheck, readConversation, readInbox, sendMessage, sendReplyApi, type AutoEnv } from "../src/content/auto";
import type { ToContent } from "../src/shared/messages";
import manifest from "../manifest.json";
import pkg from "../package.json";

/**
 * Automatisation complète dans le navigateur (D64), sur des pages SYNTHÉTIQUES (happy-dom) et une API
 * `chrome` simulée : le service worker n'agit que sur ordre du serveur, dans un onglet inactif qu'il a
 * ouvert, et rend compte ; le script de page lit sans cliquer, n'envoie qu'après avoir reconnu la
 * conversation, confirme l'envoi, et s'arrête au premier signal de Vinted.
 */
const conversationFixture = readFileSync(new URL("../../../packages/connectors/src/vinted/fixtures/conversation-page.v1.html", import.meta.url), "utf8");

function page(url: string, html: string): { win: Window; env: AutoEnv } {
  const win = new Window({ url });
  win.document.write(html);
  // Pas de réseau en test : l'API Vinted « ne répond pas », la lecture retombe sur la page.
  (win as unknown as { fetch: unknown }).fetch = async () => { throw new Error("hors ligne"); };
  let t = 0;
  const env: AutoEnv = { doc: win.document as unknown as Document, url: () => win.location.href, wait: async (ms) => { t += ms; await new Promise((r) => setTimeout(r, 0)); }, now: () => t };
  return { win, env };
}

/** La page « répond » à l'envoi en affichant le message (comme le ferait Vinted). */
function withEcho(win: Window) {
  const doc = win.document;
  doc.querySelector("form")!.addEventListener("submit", (e) => {
    e.preventDefault();
    const ta = doc.querySelector("textarea") as unknown as HTMLTextAreaElement;
    const li = doc.createElement("li");
    li.setAttribute("data-testid", "message-own-9");
    li.setAttribute("data-direction", "outbound");
    const p = doc.createElement("p");
    p.setAttribute("data-testid", "message-own-9-body");
    p.textContent = ta.value;
    li.appendChild(p);
    doc.querySelector("ul")!.appendChild(li);
  });
}

const CAPTCHA = `<!doctype html><html lang="fr"><head><title>Un instant…</title></head><body><div id="challenge-running"></div><h1>Vérifiez que vous êtes humain</h1></body></html>`;
const INBOX = `<!doctype html><html><body><ul>
  <li><a href="/inbox/1001"><span>Léa</span><span data-testid="inbox-unread-badge">1</span></a></li>
  <li><a href="/inbox/1002"><span>Paul</span></a></li>
  <li><a href="https://evil.example.com/inbox/6666">Faux</a></li>
</ul></body></html>`;

describe("extension 0.3.0 : manifeste", () => {
  it("version 0.3.0, permission « alarms », aucune permission « cookies »", () => {
    expect(manifest.version).toBe("3.4.0");
    expect(pkg.version).toBe("3.4.0");
    expect(manifest.permissions).toContain("alarms");
    expect(JSON.stringify(manifest.permissions)).not.toMatch(/cookies|webRequest|debugger/);
  });
});

describe("script de page : lecture et envoi (pages synthétiques)", () => {
  it("messagerie : non lues seulement, liens d'un autre site ignorés", async () => {
    const { env } = page("https://www.vinted.fr/inbox", INBOX);
    expect(await readInbox(env, 5)).toEqual({ ok: true, listSource: "dom", listed: 2, chosen: ["1001"] });
  });

  it("messagerie non reconnue : aucune conversation, diagnostic de structure sans texte", async () => {
    const { env } = page("https://www.vinted.fr/inbox", `<!doctype html><html><body><div data-testid="fil-42">Texte privé</div></body></html>`);
    const r = await readInbox(env, 5);
    expect(r).toMatchObject({ ok: true, listSource: "none", chosen: [] });
    expect(JSON.stringify(r)).not.toContain("Texte privé");
  });

  it("messagerie « main » (api.vinted.fr) : lecture puis réponse sur l'uuid, avec { content } et les en-têtes du site", async () => {
    const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const { win, env } = page("https://www.vinted.fr/inbox/12345", '<html lang="fr-FR"><head><meta name="csrf-token" content="jeton-csrf"></head><body></body></html>');
    const calls: { url: string; method: string; body?: string; headers: Record<string, string> }[] = [];
    const conv = { id: UUID, core_id_deprecated: 12345, opposite_users: [{ type: "user", data: { id: 77, login_name: "lea_m" } }], messages: [{ sender_id: 77, created_at: "2026-12-20T10:00:00Z", data: { entity_type: "message", entity: { body: "Dispo ?", user_id: 77 } } }] };
    (win as unknown as { fetch: unknown }).fetch = async (url: string, init: { method: string; body?: string; headers: Record<string, string> }) => {
      if (url.includes("/users/current")) return { ok: true, status: 200, text: async () => JSON.stringify({ user: { id: 5, login: "moi" } }) };
      calls.push({ url, method: init.method, body: init.body, headers: init.headers });
      return { ok: true, status: 200, text: async () => JSON.stringify(conv) };
    };
    const read = await readConversation(env, "12345");
    expect(read).toMatchObject({ ok: true, conversation: { buyerHandle: "lea_m", messages: [{ direction: "inbound", body: "Dispo ?" }] } });
    expect(calls[0]!.url).toBe("https://api.vinted.fr/messaging/main/conversations/12345");
    expect(calls[0]!.headers).toMatchObject({ "x-csrf-token": "jeton-csrf", platform: "web", locale: "fr-FR" });
    calls.length = 0;
    expect(await sendReplyApi(env, "12345", "Oui !")).toBe("sent");
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["GET https://api.vinted.fr/messaging/main/conversations/12345", `POST https://api.vinted.fr/messaging/main/conversations/${UUID}/replies`]);
    expect(JSON.parse(calls[1]!.body!)).toEqual({ content: "Oui !", is_personal_data_sharing_check_skipped: false, photo_temp_uuids: null });
  });

  it("envoi par l'API : POST /replies avec le jeton CSRF de la page ; refus net → la page ; erreur 5xx → inconnu, rien de renvoyé", async () => {
    const { win, env } = page("https://www.vinted.fr/inbox/555", '<html><head><meta name="csrf-token" content="jeton-csrf"></head><body></body></html>');
    const calls: { url: string; body: string; csrf: string }[] = [];
    let status = 200;
    (win as unknown as { fetch: unknown }).fetch = async (url: string, init: { body: string; headers: Record<string, string> }) => {
      if (url.includes("/messaging/")) return { ok: false, status: 404, text: async () => "" };
      calls.push({ url, body: init.body, csrf: init.headers["x-csrf-token"]! });
      return { ok: status < 300, status };
    };
    expect(await sendReplyApi(env, "555", "Bonjour !")).toBe("sent");
    expect(calls[0]).toEqual({ url: "https://www.vinted.fr/api/v2/conversations/555/replies", body: JSON.stringify({ reply: { body: "Bonjour !", photo_temp_uuids: null, is_personal_data_sharing_check_skipped: false } }), csrf: "jeton-csrf" });
    status = 422;
    expect(await sendReplyApi(env, "555", "Bonjour !")).toBe("refused");
    status = 502;
    expect(await sendReplyApi(env, "555", "Bonjour !")).toBe("unknown");
    // Sans jeton CSRF sur la page : rien n'est tenté par l'API.
    const bare = page("https://www.vinted.fr/inbox/555", "<html><body></body></html>");
    expect(await sendReplyApi(bare.env, "555", "Bonjour !")).toBe("refused");
  });

  it("API Vinted d'abord : liste des conversations et conversation lues en JSON, sans dépendre de la page", async () => {
    const { win, env } = page("https://www.vinted.fr/inbox/555", "<html><body><p>chargement</p></body></html>");
    const calls: string[] = [];
    const json = (body: unknown) => ({ ok: true, headers: { get: () => "application/json" }, text: async () => JSON.stringify(body) });
    (win as unknown as { fetch: unknown }).fetch = async (url: string, init: { credentials?: string }) => {
      if (url.includes("/messaging/")) return { ok: false, status: 404, headers: { get: () => "application/json" }, text: async () => "" };
      calls.push(`${url} ${init.credentials}`);
      if (url.includes("/api/v2/inbox")) return json({ conversations: [{ id: 555, is_unread_by_current_user: true, opposite_users: [{ type: "user", data: { id: 77, login: "lea_m" } }] }, { id: 556, unread: false }] });
      return json({ conversation: { id: 555, opposite_user: { id: 77, login: "lea_m" }, transaction: { item_id: 4242 }, messages: [
        { entity_type: "message", entity: { body: "Bonjour, dispo ?", user_id: 77 }, created_at_ts: "2026-12-20T10:00:00Z" },
        { entity_type: "offer_request_message", entity: { user_id: 77, price: { amount: "12.0", currency_code: "EUR" } }, created_at_ts: "2026-12-20T10:01:00Z" },
        { entity_type: "message", entity: { body: "Oui !", user_id: 5 }, created_at_ts: "2026-12-20T10:02:00Z" },
      ] } });
    };
    // La liste n'a pas besoin du membre affiché pour l'API ; la lecture vérifie toujours la page (CAPTCHA…).
    const list = await readInbox(env, 5);
    expect(list).toMatchObject({ ok: true, listSource: "api", listed: 2, chosen: ["555"] });
    const r = await readConversation(env, "555");
    expect(r).toMatchObject({ ok: true, conversation: { ref: "555", buyerHandle: "lea_m", itemExternalRef: "4242" } });
    if (r.ok) expect(r.conversation.messages.map((m) => [m.direction, m.body, m.offerCents])).toEqual([["inbound", "Bonjour, dispo ?", null], ["inbound", "Offre : 12,00 €", 1200], ["outbound", "Oui !", null]]);
    expect(calls.every((c) => c.startsWith("https://www.vinted.fr/") && c.endsWith(" include"))).toBe(true);
  });

  it("conversation : lue par l'adaptateur v1 ; une autre conversation que celle demandée est refusée", async () => {
    const { env } = page("https://www.vinted.fr/inbox/987", conversationFixture);
    const r = await readConversation(env, "987");
    expect(r).toMatchObject({ ok: true, conversation: { ref: "987", buyerHandle: "lea_m" } });
    if (r.ok) expect(r.conversation.messages.map((m) => m.direction)).toEqual(["inbound", "outbound"]);
    expect(await readConversation(env, "988")).toMatchObject({ ok: false, code: "selector_missing" });
  });

  it("envoi : conversation reconnue, texte écrit, clic, confirmation quand le message apparaît", async () => {
    const { win, env } = page("https://www.vinted.fr/inbox/987", conversationFixture);
    withEcho(win);
    expect(await sendMessage(env, "Oui, toujours disponible.")).toEqual({ ok: true, code: "ok" });
    expect(win.document.querySelectorAll('[data-direction="outbound"]').length).toBe(2);
  });

  it("envoi sans confirmation : délai dépassé, effets « inconnus » (jamais renvoyé)", async () => {
    const { win, env } = page("https://www.vinted.fr/inbox/987", conversationFixture);
    win.document.querySelector("form")!.addEventListener("submit", (e) => e.preventDefault());
    expect(await sendMessage(env, "Bonjour", 2_000)).toEqual({ ok: false, code: "timeout", sideEffects: "unknown" });
  });

  it("page non reconnue : rien n'est écrit ni cliqué ; CAPTCHA : arrêt avec le code", async () => {
    const { win, env } = page("https://www.vinted.fr/inbox/987", `<!doctype html><html><body><form><textarea name="message"></textarea><button type="submit">Envoyer</button></form></body></html>`);
    let clicked = 0;
    win.document.querySelector("button")!.addEventListener("click", () => clicked++);
    expect(await sendMessage(env, "Bonjour")).toEqual({ ok: false, code: "selector_missing", sideEffects: "none" });
    expect(clicked).toBe(0);
    expect((win.document.querySelector("textarea") as unknown as HTMLTextAreaElement).value).toBe("");
    const captcha = page("https://www.vinted.fr/inbox/987", CAPTCHA);
    expect(await sendMessage(captcha.env, "Bonjour")).toMatchObject({ ok: false, code: "captcha", sideEffects: "none" });
    expect(await readInbox(page("https://www.vinted.fr/inbox", CAPTCHA).env, 5)).toMatchObject({ ok: false, code: "captcha" });
  });
});

/** Dépendances simulées : chaque appel est enregistré. */
function fakeDeps(next: unknown, answers: Partial<Record<ToContent["type"], unknown[]>> = {}) {
  const calls: { api: { method: string; path: string; body?: unknown }[]; opened: string[]; navigated: string[]; asked: ToContent[]; closed: number[]; scheduled: number[] } = { api: [], opened: [], navigated: [], asked: [], closed: [], scheduled: [] };
  const deps: AutoDeps = {
    deviceId: DEVICE,
    async api<T>(method: "GET" | "POST", path: string, body?: unknown) {
      calls.api.push({ method, path, body });
      return (path.startsWith("/api/ext/auto/next") ? next : { status: "recorded" }) as T;
    },
    async openTab(url) { calls.opened.push(url); return 7; },
    async navigate(_tab, url) { calls.navigated.push(url); return true; },
    async ask<T>(_tab: number, msg: ToContent) { calls.asked.push(msg); return ((answers[msg.type] ?? []).shift() ?? null) as T | null; },
    async closeTab(tab) { calls.closed.push(tab); },
    schedule(m) { calls.scheduled.push(m); },
    now: () => 1000,
  };
  return { deps, calls };
}

const JOB = "11111111-1111-4111-8111-111111111111";
const DEVICE = "navigateur0123456789abcdef";
const MEMBER = { memberId: "42", handle: "vendeuse_lea" };

describe("service worker : un réveil, une action décidée par le serveur", () => {
  it("attendre : rien n'est ouvert, réveil au délai du serveur", async () => {
    const { deps, calls } = fakeDeps({ action: "wait", reason: "outside_active_hours", retryInMinutes: 30 });
    expect(await autoTick(deps)).toEqual({ kind: "wait", reason: "outside_active_hours" });
    expect(calls.opened).toEqual([]);
    expect(calls.scheduled).toEqual([30]);
  });

  it("lecture : onglet sur la messagerie, conversations retenues lues, compte rendu, onglet refermé", async () => {
    const conversation = { ref: "1001", buyerHandle: "lea", itemExternalRef: null, messages: [{ direction: "inbound", body: "Bonjour", at: null, offerCents: null }] };
    const { deps, calls } = fakeDeps(
      { action: "sync_inbox", jobId: JOB, inboxUrl: "https://www.vinted.fr/inbox", maxConversations: 5, member: MEMBER, retryInMinutes: 3 },
      { autoReadInbox: [{ ok: true, listSource: "dom", listed: 2, chosen: ["1001"] }], autoReadConversation: [{ ok: true, conversation }] },
    );
    expect(await autoTick(deps)).toEqual({ kind: "sync_inbox", code: "ok" });
    expect(calls.opened).toEqual(["https://www.vinted.fr/inbox"]);
    expect(calls.navigated).toEqual(["https://www.vinted.fr/inbox/1001"]);
    expect(calls.closed).toEqual([7]);
    const report = calls.api.find((c) => c.path === "/api/ext/auto/report")!;
    expect(report.body).toMatchObject({ jobId: JOB, code: "ok", sideEffects: "none", inbox: { listSource: "dom", listed: 2, conversations: [conversation] } });
    expect(calls.scheduled).toEqual([3]);
  });

  it("CAPTCHA pendant la lecture : arrêt immédiat, compte rendu du code, conversations suivantes jamais ouvertes", async () => {
    const { deps, calls } = fakeDeps(
      { action: "sync_inbox", jobId: JOB, inboxUrl: "https://www.vinted.fr/inbox", maxConversations: 5, member: MEMBER, retryInMinutes: 3 },
      { autoReadInbox: [{ ok: true, listSource: "dom", listed: 2, chosen: ["1001", "1002"] }], autoReadConversation: [{ ok: false, code: "captcha", sideEffects: "none" }] },
    );
    expect(await autoTick(deps)).toEqual({ kind: "sync_inbox", code: "captcha" });
    expect(calls.navigated).toEqual(["https://www.vinted.fr/inbox/1001"]);
    expect(calls.api.find((c) => c.path === "/api/ext/auto/report")!.body).toMatchObject({ code: "captcha" });
    expect(calls.closed).toEqual([7]);
  });

  it("envoi : texte du serveur transmis à la page, compte rendu ; pas de réponse du script → effets inconnus", async () => {
    const send = { action: "send", jobId: JOB, conversationUrl: "https://www.vinted.fr/inbox/1001", text: "Bonjour, oui !", member: MEMBER, retryInMinutes: 3 };
    const ok = fakeDeps(send, { autoSend: [{ ok: true, code: "ok" }] });
    expect(await autoTick(ok.deps)).toEqual({ kind: "send", code: "ok" });
    expect(ok.calls.asked).toEqual([{ type: "autoSend", text: "Bonjour, oui !", member: MEMBER }]);
    // Le navigateur se présente : seul celui qui a activé l'interrupteur reçoit des actions.
    expect(ok.calls.api[0]!.path).toBe(`/api/ext/auto/next?device=${DEVICE}&caps=favorites`);
    const silent = fakeDeps(send, {});
    expect(await autoTick(silent.deps)).toEqual({ kind: "send", code: "error" });
    expect(silent.calls.api.find((c) => c.path === "/api/ext/auto/report")!.body).toMatchObject({ code: "error", sideEffects: "unknown" });
  });

  it("adresse hors Vinted ou hors messagerie : jamais ouverte", async () => {
    for (const url of ["https://evil.example.com/inbox/1", "https://www.vinted.fr/items/1", "http://www.vinted.fr/inbox/1", "https://www.vinted.de/inbox/1", "https://www.vinted.fr/inbox/1?x=1"]) expect(autoTargetAllowed(url, "conversation"), url).toBe(false);
    const { deps, calls } = fakeDeps({ action: "send", jobId: JOB, conversationUrl: "https://evil.example.com/inbox/1", text: "x", member: MEMBER, retryInMinutes: 3 });
    expect(await autoTick(deps)).toEqual({ kind: "send", code: "error" });
    expect(calls.opened).toEqual([]);
  });

  it("API chrome : onglet INACTIF, attente du chargement, message non remis réessayé, remis sans réponse jamais renvoyé, réveil programmé", async () => {
    const created: { url: string; active: boolean }[] = [];
    const sent: unknown[] = [];
    const alarms: { name: string; delay: number }[] = [];
    let sendCalls = 0;
    const listeners = new Set<(id: number, info: { status?: string }) => void>();
    const chromeMock: ChromeLike = {
      tabs: {
        async create(props) { created.push(props); setTimeout(() => { for (const l of listeners) l(42, { status: "complete" }); }, 5); return { id: 42, status: "loading" }; },
        async update() { return {}; },
        async get() { return { status: "loading" }; },
        async remove() {},
        async sendMessage(_id, msg) {
          sendCalls++;
          sent.push(msg);
          if (sendCalls === 1) throw new Error("Could not establish connection. Receiving end does not exist.");
          if (sendCalls === 2) throw new Error("The message port closed before a response was received.");
          return { ok: true };
        },
        onUpdated: { addListener: (l) => listeners.add(l), removeListener: (l) => listeners.delete(l) },
      },
      alarms: { create: (name, info) => alarms.push({ name, delay: info.delayInMinutes }) },
    };
    const deps = chromeAutoDeps(chromeMock, async () => ({}) as never, { sleep: async () => {} });
    const tab = await deps.openTab("https://www.vinted.fr/inbox/1");
    expect(tab).toBe(42);
    expect(created).toEqual([{ url: "https://www.vinted.fr/inbox/1#selio-fenetre", active: false }]);
    // 1er essai non remis → nouvel essai ; 2e remis sans réponse → null, jamais un 3e envoi.
    expect(await deps.ask(42, { type: "autoSend", text: "Bonjour", member: MEMBER })).toBeNull();
    expect(sent).toHaveLength(2);
    // Un onglet que l'extension n'a pas ouvert n'est jamais piloté.
    expect(await deps.ask(99, { type: "autoReadInbox", max: 5, member: MEMBER })).toBeNull();
    deps.schedule(0.1);
    deps.schedule(3);
    expect(alarms).toEqual([{ name: AUTO_ALARM, delay: 0.5 }, { name: AUTO_ALARM, delay: 3 }]);
  });
});

/** En-tête Vinted synthétique avec le membre connecté (menu du compte, adaptateur `v1-tools`). */
const header = (memberId: string, handle: string) => `<header><div data-testid="header--user-menu"><a href="/member/${memberId}-${handle}">${handle}</a></div></header>`;

describe("bon compte Vinted dans le navigateur (vérifié avant de lire ou d'envoyer)", () => {
  it("même membre : lecture faite ; autre membre : « wrong_account », rien lu, aucun effet", async () => {
    const good = page("https://www.vinted.fr/inbox", INBOX.replace("<body>", `<body>${header("42", "vendeuse_lea")}`));
    expect(await readInbox(good.env, 5, MEMBER)).toMatchObject({ ok: true, chosen: ["1001"] });
    const other = page("https://www.vinted.fr/inbox", INBOX.replace("<body>", `<body>${header("77", "autre_compte")}`));
    const r = await readInbox(other.env, 5, MEMBER);
    expect(r).toEqual({ ok: false, code: "wrong_account", sideEffects: "none" });
    expect(JSON.stringify(r)).not.toContain("1001");
    // Pseudo seulement (identifiant inconnu côté Selio) : comparé sans tenir compte de la casse.
    expect(memberCheck(good.env, { memberId: null, handle: "Vendeuse_Lea" })).toBeNull();
    expect(memberCheck(other.env, { memberId: null, handle: "vendeuse_lea" })).toMatchObject({ code: "wrong_account" });
    // Déconnecté : « not_logged_in » ; membre illisible sur la page : on continue avec le compte connecté.
    const out = page("https://www.vinted.fr/inbox", `<!doctype html><html><body><header><a data-testid="header--login-button" href="/member/signup">Connexion</a></header></body></html>`);
    expect(memberCheck(out.env, MEMBER)).toMatchObject({ code: "not_logged_in" });
    expect(memberCheck(page("https://www.vinted.fr/inbox", INBOX).env, MEMBER)).toBeNull();
    expect(await readInbox(page("https://www.vinted.fr/inbox", INBOX).env, 5, MEMBER)).toMatchObject({ ok: true, chosen: ["1001"] });
  });

  it("envoi sur le mauvais compte : rien n'est écrit ni cliqué", async () => {
    const { win, env } = page("https://www.vinted.fr/inbox/987", conversationFixture.replace("<body>", `<body>${header("77", "autre_compte")}`));
    let submitted = false;
    win.document.querySelector("form")?.addEventListener("submit", (e) => { e.preventDefault(); submitted = true; });
    expect(await sendMessage(env, "Bonjour", 2_000, MEMBER)).toEqual({ ok: false, code: "wrong_account", sideEffects: "none" });
    expect(submitted).toBe(false);
    expect((win.document.querySelector("textarea") as unknown as HTMLTextAreaElement | null)?.value ?? "").toBe("");
  });

  it("service worker : « wrong_account » rendu tel quel au serveur, sans autre conversation ouverte", async () => {
    const { deps, calls } = fakeDeps(
      { action: "sync_inbox", jobId: JOB, inboxUrl: "https://www.vinted.fr/inbox", maxConversations: 5, member: MEMBER, retryInMinutes: 3 },
      { autoReadInbox: [{ ok: false, code: "wrong_account", sideEffects: "none" }] },
    );
    expect(await autoTick(deps)).toEqual({ kind: "sync_inbox", code: "wrong_account" });
    expect(calls.navigated).toEqual([]);
    expect(calls.asked[0]).toMatchObject({ type: "autoReadInbox", member: MEMBER });
    expect(calls.api.find((c) => c.path === "/api/ext/auto/report")!.body).toMatchObject({ code: "wrong_account", sideEffects: "none" });
  });
});
