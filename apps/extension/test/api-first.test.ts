import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { editPrice, publishListing, readConversation, readInbox, sendReplyApi, sendFirstMessage, sendMessage, type AutoEnv } from "../src/content/auto";
import { parseOfferContext } from "../src/content/offers-api";

/** L'API d'abord, la page seulement si Vinted refuse net ; jamais de doublon ni d'offre au mauvais montant (API simulée). */
type Reply = { status?: number; body?: unknown; text?: string };
type Api = (call: string, body: unknown) => Reply | undefined;
const ME = { body: { user: { id: 77, login: "bl21ds" } } };
const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2w==";

function page(url: string, html: string, api: Api) {
  const win = new Window({ url });
  win.document.write(html);
  const calls: { call: string; body: unknown; headers: Record<string, string> }[] = [];
  (win as unknown as { fetch: unknown }).fetch = async (u: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
    const call = `${init.method ?? "GET"} ${u.replace("https://www.vinted.fr", "").replace("https://api.vinted.fr", "api:")}`;
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    calls.push({ call, body, headers: init.headers ?? {} });
    const r: Reply | undefined = call === "GET /api/v2/users/current" ? ME : api(call, body);
    if (!r) throw new Error("hors ligne");
    const status = r.status ?? 200;
    return { ok: status < 300, status, headers: { get: () => "application/json" }, text: async () => r.text ?? JSON.stringify(r.body ?? {}) };
  };
  let t = 0;
  const env: AutoEnv = { doc: win.document as unknown as Document, url: () => win.location.href, wait: async (ms) => { t += ms; await new Promise((r) => setTimeout(r, 0)); }, now: () => t };
  return { win, env, calls, writes: () => calls.filter((c) => !c.call.startsWith("GET")).map((c) => c.call) };
}

const ITEM = { id: 555, title: "Pull", description: "Chaud", price: { amount: "30.0", currency_code: "EUR" }, catalog_id: 1812, brand_id: 362, brand_dto: { id: 362, title: "Carhartt" }, size_id: 208, status_id: 3, color1_id: 1, package_size_id: 2, photos: [{ id: 11, orientation: 0 }, { id: 12 }], item_attributes: [{ code: "material", ids: [44] }], measurement_length: 60 };

describe("publication par l'API", () => {
  const LISTING = { title: "Pull", description: "Chaud", priceCents: 2500, brand: null, size: null, condition: null, category: null, colors: [], photos: [PHOTO, PHOTO], sourceRef: "555" };
  const FORM = '<html><body><form><input type="file" data-testid="add-photos-input" multiple><input data-testid="title--input"></form><button data-testid="upload-form-save-button">Ajouter</button></body></html>';
  const run = (publish: Reply | undefined, live: () => boolean = () => false) => {
    let n = 100, clicks = 0;
    const p = page("https://www.vinted.fr/items/new", FORM, (call) => {
      if (call === "GET /api/v2/item_upload/items/555") return { body: { item: ITEM } };
      if (call === "POST /api/v2/photos") return { body: { id: ++n } };
      if (call === "POST /api/v2/item_upload/items") return publish;
      if (call.startsWith("GET /api/v2/wardrobe/77/")) return { body: { items: [...(live() ? [{ id: 9001, title: "Pull" }] : []), { id: 555, title: "Pull" }] } };
      return undefined;
    });
    p.win.document.querySelector("button")!.addEventListener("click", () => { clicks++; });
    return { ...p, clicks: () => clicks };
  };

  it("photos puis annonce : valeurs exactes de l'ancienne, nouveau prix, formulaire jamais touché", async () => {
    const p = run({ body: { item: { id: 9001 } } });
    expect(await publishListing(p.env, LISTING)).toEqual({ ok: true, code: "ok", publishedRef: "9001" });
    expect(p.writes()).toEqual(["POST /api/v2/photos", "POST /api/v2/photos", "POST /api/v2/item_upload/items"]);
    const post = p.calls.find((c) => c.call === "POST /api/v2/item_upload/items")!;
    expect(post.body).toMatchObject({ item: { id: null, title: "Pull", price: 25, catalog_id: 1812, brand_id: 362, brand: "Carhartt", package_size_id: 2, color_ids: [1], assigned_photos: [{ id: 101 }, { id: 102 }], measurement_length: 60, item_attributes: [{ code: "material", ids: [44] }, { code: "condition", ids: [3] }, { code: "size", ids: [208] }] } });
    expect(post.headers["x-enable-dynamic-attribute-size"]).toBe("true");
    // Photos : le navigateur fixe lui-même le type du formulaire.
    expect(p.calls.find((c) => c.call === "POST /api/v2/photos")!.headers["content-type"]).toBeUndefined();
    expect(p.clicks()).toBe(0);
  });

  it("refus net : le formulaire prend le relais", async () => {
    const p = run({ status: 422, body: { code: 99 } });
    await publishListing(p.env, LISTING, 1_000);
    expect(p.clicks()).toBe(1);
  });

  it("réponse perdue : l'annonce retrouvée dans le dressing, sinon « inconnu » ; jamais publiée deux fois", async () => {
    let reads = 0;
    const found = run(undefined, () => ++reads > 1);
    expect(await publishListing(found.env, LISTING)).toEqual({ ok: true, code: "ok", publishedRef: "9001" });
    const lost = run({ status: 502 });
    expect(await publishListing(lost.env, LISTING)).toEqual({ ok: false, code: "timeout", sideEffects: "unknown" });
    for (const p of [found, lost]) {
      expect(p.writes().filter((c) => c.endsWith("/item_upload/items"))).toHaveLength(1);
      expect(p.clicks()).toBe(0);
    }
  });

  it("compte limité par Vinted ou contrôle de sécurité : arrêt complet, pas de formulaire", async () => {
    for (const [reply, code] of [[{ status: 400, body: { code: 162, message_code: "listing_restricted" } }, "blocked"], [{ status: 403, text: "https://geo.captcha-delivery.com" }, "captcha"], [{ status: 429 }, "rate_limited"]] as const) {
      const p = run(reply);
      expect(await publishListing(p.env, LISTING)).toEqual({ ok: false, code, sideEffects: "none" });
      expect(p.clicks()).toBe(0);
    }
  });
});

describe("prix par l'API", () => {
  const FORM = '<html><body><form><input data-testid="price-input--input" value="30"><button type="button" data-testid="upload-form-save-button">Enregistrer</button></form></body></html>';
  const run = (put: (item: Record<string, unknown>) => Reply & { after?: Record<string, unknown> }) => {
    let item: Record<string, unknown> = { ...ITEM };
    const p = page("https://www.vinted.fr/items/555/edit", FORM, (call, body) => {
      if (call.startsWith("GET /api/v2/item_upload/items/555")) return { body: { item } };
      if (call === "PUT /api/v2/item_upload/items/555") { const r = put((body as { item: Record<string, unknown> }).item); if (r.after) item = { ...item, ...r.after }; return r; }
      return undefined;
    });
    p.win.document.querySelector("button")!.addEventListener("click", () => p.win.history.pushState({}, "", "/items/555"));
    return p;
  };

  it("annonce renvoyée à l'identique avec le nouveau prix, puis relue", async () => {
    let sent: Record<string, unknown> = {};
    const p = run((i) => { sent = i; return { after: { price: { amount: "25.0", currency_code: "EUR" } } }; });
    expect(await editPrice(p.env, 2500, 1_000)).toEqual({ ok: true, code: "ok" });
    expect(sent).toMatchObject({ id: 555, price: 25, title: "Pull", description: "Chaud", assigned_photos: [{ id: 11 }, { id: 12 }], measurement_length: 60 });
    expect(p.env.url()).toContain("/edit");
  });

  it("refus net : le formulaire prend le relais", async () => {
    const p = run(() => ({ status: 422 }));
    expect(await editPrice(p.env, 2500, 1_000)).toEqual({ ok: true, code: "ok" });
    expect(p.env.url()).toBe("https://www.vinted.fr/items/555");
  });

  it("autre chose que le prix a changé : signalé en échec, et l'API n'est plus utilisée pour les prix", async () => {
    const p = run(() => ({ after: { price: { amount: "25.0", currency_code: "EUR" }, brand_id: null, brand_dto: null } }));
    expect(await editPrice(p.env, 2500, 1_000)).toEqual({ ok: false, code: "error", sideEffects: "unknown" });
    await editPrice(p.env, 2000, 1_000);
    expect(p.writes()).toHaveLength(1);
  });
});

describe("offres par l'API", () => {
  const offer = (over: Record<string, unknown> = {}, by = 5) => ({ entity_type: "offer_request_message", created_at_ts: "2026-12-22T10:00:00Z", entity: { id: 900, offer_request_id: 321, user_id: by, price: { amount: "20.0", currency_code: "EUR" }, status: "pending", ...over } });
  const conv = (messages: unknown[]) => ({ conversation: { id: 123, opposite_user: { id: 5, login: "lea" }, transaction: { id: 7001, item_id: 555 }, messages } });
  const run = (messages: unknown[], reply: Reply | undefined = {}) => page("https://www.vinted.fr/inbox/123", "<html><body></body></html>", (call) => {
    if (call === "GET /api/v2/conversations/123") return { body: conv(messages) };
    if (call.includes("/transactions/")) return reply;
    if (call === "POST /api/v2/conversations/123/replies") return {};
    return { status: 404 };
  });
  const texts = (p: ReturnType<typeof run>) => p.calls.filter((c) => c.call.endsWith("/replies")).map((c) => (c.body as { reply: { body: string } }).reply.body);
  const accept = { kind: "accept", cents: 2000, text: "Offre acceptée" } as const;
  const counter = { kind: "counter", cents: 2500, text: "Je vous envoie une offre" } as const;

  it("accepter : la bonne offre, puis le message qui l'annonce", async () => {
    const p = run([offer()]);
    expect(await sendMessage(p.env, "Faites l'offre", 1_000, undefined, accept)).toEqual({ ok: true, code: "ok", offerDone: true });
    expect(p.writes()[0]).toBe("PUT /api/v2/transactions/7001/offer_requests/321/accept");
    expect(texts(p)).toEqual(["Offre acceptée"]);
  });

  it("contre-offre envoyée comme offre Vinted", async () => {
    const p = run([offer()]);
    expect(await sendMessage(p.env, "Faites l'offre", 1_000, undefined, counter)).toMatchObject({ ok: true, offerDone: true });
    expect(p.calls.find((c) => c.call === "POST /api/v2/transactions/7001/offers")!.body).toEqual({ offer: { currency: "EUR", price: "25" } });
  });

  it("montant changé, offre close, offre du vendeur ou refus de Vinted : aucune offre, le message prévu part seul", async () => {
    for (const messages of [[offer({ price: { amount: "15.0", currency_code: "EUR" } })], [offer({ status: "declined" })], [offer({ current: false })], [offer({}, 77)], []]) {
      const p = run(messages);
      expect(await sendMessage(p.env, "Faites l'offre", 1_000, undefined, accept)).toEqual({ ok: true, code: "ok" });
      expect(p.writes().some((c) => c.includes("/transactions/"))).toBe(false);
      expect(texts(p)).toEqual(["Faites l'offre"]);
    }
    const refused = run([offer()], { status: 422 });
    expect(await sendMessage(refused.env, "Faites l'offre", 1_000, undefined, accept)).toEqual({ ok: true, code: "ok" });
    expect(texts(refused)).toEqual(["Faites l'offre"]);
  });

  it("réponse perdue : aucun message, aucun second essai", async () => {
    const p = run([offer()], { status: 502 });
    expect(await sendMessage(p.env, "Faites l'offre", 1_000, undefined, accept)).toEqual({ ok: false, code: "timeout", sideEffects: "unknown" });
    expect(texts(p)).toEqual([]);
  });

  it("nouvelle messagerie : dernière offre retenue", () => {
    const m = (at: string, amount: string, id: number) => ({ created_at: at, sender_id: 5, data: { entity_type: "offer_request_message", entity: { offer_request_id: id, price: { amount, currency_code: "EUR" } } } });
    expect(parseOfferContext(JSON.stringify({ transaction_id: 7, opposite_users: [{ data: { id: 5 } }], messages: [m("2026-12-22T11:00:00Z", "22", 2), m("2026-12-22T10:00:00Z", "20", 1)] }))).toEqual({ transactionId: "7", request: { id: "2", cents: 2200, pending: true } });
  });
});

describe("messagerie : réponses réelles de Vinted", () => {
  const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const OTHER = "11111111-2222-4333-8444-555555555555";
  const conv = (extra: object = {}) => ({ id: UUID, conversation_type: "inquiry", opposite_users: [{ type: "member", data: { id: 5, login_name: "lea" } }], data: { transaction_id: 7, items: [{ inventory_item_id: 555 }] }, messages: [
    { created_at: "2026-12-24T09:00:00Z", sender_id: 0, data: { entity_type: "status_message", content: "Commande expédiée" } },
    { created_at: "2026-12-24T08:00:00Z", sender_id: 5, data: { entity_type: "message", entity: { body: "Dispo ?", user_id: 5 } } },
  ], ...extra });
  const LIST = { conversations: [
    { id: OTHER, conversation_type: "system", is_unread_by_current_user: true, opposite_users: [{ type: "system" }], data: {} },
    { id: UUID, conversation_type: "inquiry", is_unread_by_current_user: true, opposite_users: [{ type: "member", data: { id: 5, login_name: "lea" } }], data: { inventory_items: [{ id: 555 }] }, last_message: { created_at: "2026-12-24T08:00:00Z" } },
  ], pagination: {} };
  const inbox = (r: Reply | undefined) => page("https://www.vinted.fr/inbox", "<html><body></body></html>", (c) => (c.startsWith("GET api:/messaging/main/inbox") ? r : { status: 404 }));

  it("liste sans numéro : les conversations sont lues par leur uuid, celles de Vinted écartées", async () => {
    expect(await readInbox(inbox({ body: LIST }).env, 5)).toMatchObject({ ok: true, listSource: "api", listed: 1, chosen: [UUID] });
  });
  it("conversation : numéro gardé comme référence s'il est donné, sinon l'uuid ; les avis de Vinted ne comptent pas", async () => {
    const read = (body: unknown) => readConversation(page(`https://www.vinted.fr/inbox/${UUID}`, "<html><body></body></html>", (c) => (c === `GET api:/messaging/main/conversations/${UUID}` ? { body } : undefined)).env, UUID);
    expect(await read(conv({ core_id_deprecated: 123 }))).toMatchObject({ ok: true, conversation: { ref: "123", buyerHandle: "lea", itemExternalRef: "555", messages: [{ direction: "inbound", body: "Dispo ?" }] } });
    expect(await read(conv())).toMatchObject({ ok: true, conversation: { ref: UUID } });
    expect(await read(conv({ messages: [] }))).toMatchObject({ ok: true, conversation: { messages: [] } });
  });
  it("réponse à une conversation connue par son uuid : envoyée directement, jamais à l'ancienne adresse", async () => {
    const p = page(`https://www.vinted.fr/inbox/${UUID}`, "<html><body></body></html>", () => ({ status: 422 }));
    expect(await sendReplyApi(p.env, UUID, "Oui")).toBe("refused");
    expect(p.calls.map((c) => c.call)).toEqual([`POST api:/messaging/main/conversations/${UUID}/replies`]);
  });
  it("échec jamais muet : code de Vinted rendu, format inconnu dit, messagerie vide acceptée", async () => {
    expect(await readInbox(inbox({ status: 401 }).env, 5)).toMatchObject({ ok: false, code: "error", vintedStatus: 401 });
    expect(await readInbox(inbox(undefined).env, 5)).toMatchObject({ ok: false, code: "error", vintedStatus: 0 });
    expect(await readInbox(inbox({ status: 403, text: "captcha-delivery" }).env, 5)).toMatchObject({ ok: false, code: "captcha" });
    expect(await readInbox(inbox({ body: { conversations: [{ id: "autre-format" }] } }).env, 5)).toMatchObject({ ok: false, code: "selector_missing" });
    expect(await readInbox(inbox({ body: { conversations: [] } }).env, 5)).toMatchObject({ ok: true, listSource: "api", listed: 0 });
  });
  it("session en cours de renouvellement (401) : un second essai suffit", async () => {
    let n = 0;
    const p = page("https://www.vinted.fr/inbox", "<html><body></body></html>", (c) => (c.startsWith("GET api:/messaging/main/inbox") ? (n++ === 0 ? { status: 401 } : { body: LIST }) : { status: 404 }));
    expect(await readInbox(p.env, 5)).toMatchObject({ ok: true, chosen: [UUID] });
  });
});

describe("messages aux favoris", () => {
  const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const NOTIF = { notifications: [{ entry_type: 20, body: "faustina a ajouté ton article Jean Levis à ses favoris", link: "/member/5?user_id=5", subject_id: 555, subject_title: "Jean Levis", updated_at: "2026-12-23T10:00:00Z" }, { entry_type: 3, body: "Autre chose" }] };
  it("favoris lus pendant la synchronisation, seulement si Selio le demande", async () => {
    const run = () => page("https://www.vinted.fr/inbox", "<html><body></body></html>", (call) => (call.startsWith("GET api:/inbox-notifications/") ? { body: NOTIF } : { body: { conversations: [] } }));
    expect(await readInbox(run().env, 5, undefined, true)).toMatchObject({ ok: true, favorites: [{ buyerHandle: "faustina", buyerMemberId: "5", itemExternalRef: "555", itemTitle: "Jean Levis" }] });
    const p = run();
    expect(await readInbox(p.env, 5)).not.toHaveProperty("favorites");
    expect(p.calls.some((c) => c.call.includes("notifications"))).toBe(false);
  });
  const first = (open: Reply | undefined, reply: Reply | undefined = {}) => page("https://www.vinted.fr/inbox", "<html><body></body></html>", (call) => (call.endsWith("/inquiries") ? open : call.endsWith("/replies") ? reply : undefined));
  const to = { receiverId: "5", itemRef: "555" };
  it("sans conversation : elle est ouverte sur l'article, puis le message part", async () => {
    const p = first({ body: { conversation_id: UUID } });
    expect(await sendFirstMessage(p.env, to, "Bonjour !")).toEqual({ ok: true, code: "ok" });
    expect(p.calls.filter((c) => c.call.startsWith("POST")).map((c) => [c.call, c.body])).toEqual([["POST api:/messaging/main/inquiries", { item_ids: ["555"], receiver_id: "5" }], [`POST api:/messaging/main/conversations/${UUID}/replies`, { content: "Bonjour !", is_personal_data_sharing_check_skipped: false, photo_temp_uuids: null }]]);
  });
  it("refus, captcha ou réponse perdue : rien n'est renvoyé", async () => {
    expect(await sendFirstMessage(first({ status: 422 }).env, to, "x")).toEqual({ ok: false, code: "error", sideEffects: "none" });
    expect(await sendFirstMessage(first({ status: 403, text: "captcha-delivery" }).env, to, "x")).toEqual({ ok: false, code: "captcha", sideEffects: "none" });
    expect(await sendFirstMessage(first(undefined).env, to, "x")).toEqual({ ok: false, code: "timeout", sideEffects: "unknown" });
    expect(await sendFirstMessage(first({ body: { conversation_id: UUID } }, { status: 502 }).env, to, "x")).toEqual({ ok: false, code: "timeout", sideEffects: "unknown" });
  });
});
