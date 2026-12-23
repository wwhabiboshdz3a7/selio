import { fire } from "./events";
import { vintedHeaders } from "./vinted-headers";
import { runtimeErrorMessage } from "../shared/runtime";
import { COMPOSER_SELECTORS, conversationRefFromUrl, detectPage, eurAmountCents, parseConversationApiPayload, parseConversationPage, parseItemPage, ADAPTER_VERSION, type MinimalDocument } from "@selio/connectors/vinted-adapter";
import { escapeHtml } from "@selio/domain";
import { toContent, type BackgroundResponse, type CapturedConversation, type CapturedItem, type ToBackground } from "../shared/messages";
import { COMPARABLES_MESSAGES, ITEM_CONDITION_LABELS, buildComparablesRequest, comparablesView, formatEuros, type ComparablesView } from "../shared/comparables";
import { renderComparables } from "./comparables-panel";
import { brandMark, icon } from "./dom-helpers";
import { PANEL_CSS } from "./panel-css";
import { AUTO_PROGRESS_KEY, progressView, type AutoProgress } from "../shared/progress";
import { EDIT_PRICE_INPUT_SELECTORS, sendFirstMessage, botPageCheck, deleteListing, editPrice, messagingRequest, sendReplyApi, publishListing, readConversation, readInbox, sendMessage, type AutoEnv } from "./auto";
import { isSellPage } from "@selio/connectors/vinted-adapter";
import { isOrdersPage } from "./labels";
import { AUTOMATION_LABELS, readAutomations, renderAutomations } from "./automations";
import { accountLinked, autoTools, renderAccount, renderFavorites, renderLabels, renderOwnItemTools, renderSellPrefill, renderWardrobe } from "./vinted-tools";

/**
 * Content script Selio (monde isolé). Lit la page visible via les adaptateurs
 * DOM versionnés, affiche un panneau dans un shadow DOM (texte uniquement,
 * jamais d'innerHTML avec des données de page) et ne déclenche aucune action
 * sans clic explicite de l'utilisateur. Il ne clique jamais « Envoyer ».
 */
const PANEL_ID = "selio-panel-host";
let open = false;

function send(msg: ToBackground): Promise<BackgroundResponse> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res: BackgroundResponse) => {
        if (chrome.runtime.lastError) resolve({ ok: false, code: "runtime", message: runtimeErrorMessage(chrome.runtime.lastError.message) });
        else resolve(res ?? { ok: false, code: "no_response", message: "Pas de réponse du service worker" });
      });
    } catch (e) {
      resolve({ ok: false, code: "runtime", message: runtimeErrorMessage(e) });
    }
  });
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: { className?: string; text?: string; title?: string } = {}, children: (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className) node.className = props.className;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.title) node.title = props.title;
  for (const c of children) node.append(typeof c === "string" ? document.createTextNode(c) : c);
  return node;
}

const eur = (c: number | null) => formatEuros(c);

function mount(): ShadowRoot {
  let host = document.getElementById(PANEL_ID);
  if (!host) {
    host = document.createElement("div");
    host.id = PANEL_ID;
    document.documentElement.appendChild(host);
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = PANEL_CSS;
    shadow.appendChild(style);
    shadowRef = shadow;
  }
  return shadowRef!;
}
let shadowRef: ShadowRoot | null = null;

function clear(shadow: ShadowRoot) {
  for (const n of Array.from(shadow.children)) if (n.tagName !== "STYLE") n.remove();
}

async function render() {
  // Outils du dressing et sauvegarde automatique : sans clic, dès que la page change (retour d'Ibrahim).
  void autoTools();
  const shadow = mount();
  clear(shadow);
  const url = location.href;
  const kind = detectPage(url);
  if (!open) {
    const btn = el("button", { className: "toggle" });
    // Pastille d'état : verte si le compte Vinted de la page est relié à Selio, rouge sinon (clic : panneau pour le relier).
    const dot = el("span", { className: "dot" });
    dot.setAttribute("aria-hidden", "true");
    // Pastille ronde, blanche, logo seul, point d'état en haut à droite (comme Bleam).
    btn.append(brandMark("auto"), dot);
    const setLinked = (linked: boolean) => {
      dot.classList.toggle("on", linked);
      btn.title = linked ? "Compte Vinted relié à Selio" : "Compte Vinted pas encore relié. Cliquez pour le relier.";
      btn.setAttribute("aria-label", `Selio : ${btn.title}`);
    };
    setLinked(false);
    btn.addEventListener("click", () => { open = true; void render(); });
    shadow.appendChild(btn);
    if (isOrdersPage(url)) {
      const labels = el("button", { className: "fbtn" });
      labels.append(icon("printer"), el("span", { text: "Bordereaux" }));
      labels.addEventListener("click", () => { open = true; void render(); });
      labels.hidden = true;
      shadow.appendChild(labels);
      void send({ type: "orgPrefs" }).then((r) => { labels.hidden = !(r.ok && (r.data as { autoLabels?: boolean } | null)?.autoLabels !== false); });
    }
    void accountLinked().then((linked) => { if (btn.isConnected) setLinked(linked); });
    return;
  }
  const wrap = el("div", { className: "wrap" });
  const card = el("div", { className: "card" });
  const head = el("div", { className: "head" }, [el("span", { className: "brand" }, [brandMark("auto"), el("span", { className: "title", text: "Selio" })])]);
  const close = el("button", { className: "ibtn sm", title: "Fermer" });
  close.setAttribute("aria-label", "Fermer");
  close.append(icon("close"));
  close.addEventListener("click", () => { open = false; void render(); });
  head.appendChild(close);
  card.appendChild(head);
  const body = el("div", { className: "body" });
  card.appendChild(body);
  wrap.appendChild(card);
  // Bulle centrée sur fond assombri : un clic à côté la ferme, comme Échap.
  wrap.addEventListener("click", (e) => { if (e.target === wrap) { open = false; void render(); } });
  wrap.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Escape") { open = false; void render(); } });
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "true");
  card.setAttribute("aria-label", "Selio");
  shadow.appendChild(wrap);
  close.focus();

  const status = await send({ type: "status" });
  const paired = status.ok && (status.data as { paired: boolean }).paired;
  if (!paired) {
    body.append(el("p", { text: "L'extension n'est pas encore reliée à votre compte Selio. Ouvrez Selio dans ce navigateur et connectez-vous : la liaison se fait toute seule." }));
    const siteUrl = status.ok ? (status.data as { siteUrl: string | null }).siteUrl : null;
    if (siteUrl && /^https?:\/\//.test(siteUrl)) {
      const go = el("button", { className: "btn primary", text: "Ouvrir Selio" });
      go.addEventListener("click", () => window.open(`${siteUrl}/app/onboarding`, "_blank", "noopener"));
      body.append(el("div", { className: "actions" }, [go]));
    }
    body.append(el("p", { className: "msg", text: status.ok ? "" : (status as { message: string }).message }));
    // Page article : la section des comparables dit pourquoi elle est vide (rien n'est envoyé).
    if (kind === "item") body.append(renderComparables(document, { state: "unpaired", message: COMPARABLES_MESSAGES.unpaired }));
    return;
  }
  body.append(el("p", { className: "msg", text: `Compte Selio : ${(status.data as { orgName: string | null }).orgName ?? "relié"}` }));

  // Compte Vinted relié en un clic (rien n'est demandé s'il l'est déjà), puis les outils de la page.
  const ctx = await renderAccount(body);
  if (location.href !== url) return;
  if (ctx.account) await renderAutomations(body);
  if (location.href !== url) return;
  const before = body.childElementCount;
  await renderSellPrefill(body, ctx);
  if (kind === "item") {
    renderItem(body, url);
    renderOwnItemTools(body, ctx);
  } else if (kind === "conversation") void renderConversation(body, url);
  else if (kind === "wardrobe") renderWardrobe(body, ctx);
  renderFavorites(body, ctx);
  renderLabels(body);
  if (body.childElementCount === before) body.append(el("p", { className: "msg", text: "Rien à faire ici. Selio vous aide sur une annonce, une conversation, votre dressing, vos notifications, vos commandes et la page « Vendre »." }));
}

function renderItem(body: HTMLElement, url: string) {
  const result = parseItemPage(document as unknown as MinimalDocument, url);
  void send({ type: "diagnostic", report: { url, pageKind: "item", adapterVersion: result.adapterVersion, ok: result.ok, missing: result.missing, warnings: result.warnings, at: new Date().toISOString() } });
  if (!result.ok || !result.data) {
    body.append(el("p", { className: "msg err", text: `Selio ne reconnaît pas cette page (il manque : ${result.missing.join(", ")}). Aucune action n'est possible tant que Selio n'est pas mis à jour.` }));
    return;
  }
  const d = result.data;
  const rows: [string, string][] = [["Titre", d.title], ["Marque", d.brand ?? "—"], ["Taille", d.size ?? "—"], ["État", d.condition ? ITEM_CONDITION_LABELS[d.condition] : "non reconnu"], ["Prix affiché", eur(d.priceCents)], ["Photos", String(d.photoUrls.length)], ["Référence", d.externalRef ?? "—"]];
  for (const [k, v] of rows) body.append(el("div", { className: "row" }, [el("span", { text: k }), el("span", { className: "num", text: v })]));
  if (result.warnings.length) body.append(el("ul", {}, result.warnings.map((w) => el("li", { text: w }))));
  // Comparables : seulement au clic (jamais à l'ouverture du panneau ni à la navigation dans Vinted), comme
  // l'annonce la politique de confidentialité (« rien ne part que lorsque vous cliquez sur une action »).
  const comparablesBox = el("div");
  const comparablesBtn = el("button", { className: "btn", text: "Voir les comparables" });
  comparablesBtn.addEventListener("click", () => void loadComparables(comparablesBox, { title: d.title, brand: d.brand, size: d.size, condition: d.condition, priceCents: d.priceCents }));
  comparablesBox.append(comparablesBtn);
  body.append(comparablesBox);
  const price = el("input");
  price.placeholder = "Prix d'achat (€)";
  price.inputMode = "decimal";
  body.append(el("label", {}, ["Prix d'achat pour le stock :", price]));
  const actions = el("div", { className: "actions" });
  const capture = el("button", { className: "btn accent", text: "Capturer vers le stock" });
  const msg = el("p", { className: "msg" });
  capture.addEventListener("click", async () => {
    capture.disabled = true;
    msg.className = "msg";
    msg.textContent = "Envoi à Selio…";
    const cents = price.value.trim() ? Math.round(Number(price.value.replace(",", ".")) * 100) : null;
    const item: CapturedItem = { externalRef: d.externalRef, url: d.url, title: d.title, brand: d.brand, size: d.size, condition: d.condition, priceCents: d.priceCents, description: d.description, photoUrls: d.photoUrls, sellerHandle: d.sellerHandle };
    const res = await send({ type: "capture", item, adapterVersion: result.adapterVersion, purchasePriceCents: Number.isFinite(cents) ? cents : null });
    if (res.ok) { msg.className = "msg ok"; msg.textContent = "Article ajouté au stock Selio (statut : en stock). Complétez prix plancher et frais dans l'application."; }
    else { msg.className = "msg err"; msg.textContent = res.message; capture.disabled = false; }
  });
  actions.append(capture);
  body.append(actions, msg);
}

/**
 * Comparables Selio (Track) : demande en lecture seule au service worker, avec les six champs de l'article
 * (titre, marque, catégorie — non lue par l'adaptateur v1, donc null —, taille, état, prix), rien d'autre.
 */
async function loadComparables(box: HTMLElement, item: Pick<CapturedItem, "title" | "brand" | "size" | "condition" | "priceCents">) {
  const show = (view: ComparablesView) => box.replaceChildren(renderComparables(document, view, { onRetry: () => void loadComparables(box, item) }));
  if (navigator.onLine === false) {
    show({ state: "offline", message: COMPARABLES_MESSAGES.offline });
    return;
  }
  show({ state: "loading" });
  const res = await send({ type: "comparables", item: buildComparablesRequest(item) });
  show(comparablesView(res));
}

/**
 * Conversation par l'API de Vinted (`GET /api/v2/conversations/<id>`, session déjà ouverte) : messages, offres,
 * acheteur, article. Null si l'API ne répond pas comme prévu (la page prend alors le relais).
 */
async function conversationFromApi(url: string): Promise<CapturedConversation | null> {
  const ref = conversationRefFromUrl(new URL(url).pathname);
  if (!ref || typeof window.fetch !== "function") return null;
  try {
    // Messagerie « main » (api.vinted.fr/messaging/main), sinon l'ancienne adresse du site.
    const env: AutoEnv = { doc: document, url: () => location.href, wait: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => Date.now() };
    const main = await messagingRequest(env, `/conversations/${ref}`);
    let text = main && main.status < 300 ? main.text : "";
    if (!text) {
      const r = await window.fetch(`${location.origin}/api/v2/conversations/${ref}`, { credentials: "include", headers: vintedHeaders(document, `${location.origin}/api/v2/conversations/${ref}`) });
      if (!r.ok || !/json/i.test(r.headers.get("content-type") ?? "")) return null;
      text = await r.text();
    }
    const api = parseConversationApiPayload(text, ref);
    if (!api || api.messages.length === 0) return null;
    const raw = JSON.parse(text) as { conversation?: { transaction?: { item_title?: unknown; item?: { title?: unknown; price?: unknown } }; item?: { title?: unknown } }; data?: { items?: { title?: unknown }[] } };
    const tr = raw.conversation?.transaction;
    const title = [tr?.item_title, tr?.item?.title, raw.conversation?.item?.title, raw.data?.items?.[0]?.title].find((v): v is string => typeof v === "string" && v.trim() !== "") ?? null;
    const price = eurAmountCents(tr?.item?.price ?? null);
    const composerFound = COMPOSER_SELECTORS.some((sel) => document.querySelector(sel) !== null);
    return {
      externalRef: api.ref,
      url,
      buyerHandle: api.buyerHandle,
      itemTitle: title ? title.slice(0, 200) : null,
      itemPriceCents: price,
      messages: api.messages.slice(-30).map((m) => ({ direction: m.direction, body: m.body.slice(0, 2000), at: m.at })),
      composerFound,
    };
  } catch {
    return null;
  }
}

async function renderConversation(body: HTMLElement, url: string) {
  const loading = el("p", { className: "msg", text: "Lecture de la conversation…" });
  body.append(loading);
  const fromApi = await conversationFromApi(url);
  const page = parseConversationPage(document as unknown as MinimalDocument, url);
  loading.remove();
  const result = fromApi ? { ok: true, data: fromApi, adapterVersion: "vinted-api-v2", missing: [] as string[], warnings: [] as string[] } : page;
  void send({ type: "diagnostic", report: { url, pageKind: "conversation", adapterVersion: result.adapterVersion, ok: result.ok, missing: result.missing, warnings: result.warnings, at: new Date().toISOString() } });
  if (!result.ok || !result.data) {
    body.append(el("p", { className: "msg err", text: `Conversation non reconnue (champs manquants : ${result.missing.join(", ")}).` }));
    return;
  }
  // Titre et prix de l'article : l'API ne les donne pas toujours, la page les complète.
  const d = { ...result.data, itemTitle: result.data.itemTitle ?? page.data?.itemTitle ?? null, itemPriceCents: result.data.itemPriceCents ?? page.data?.itemPriceCents ?? null };
  body.append(el("div", { className: "row" }, [el("span", { text: "Acheteur" }), el("span", { text: d.buyerHandle ?? "—" })]));
  body.append(el("div", { className: "row" }, [el("span", { text: "Article" }), el("span", { text: d.itemTitle ?? "—" })]));
  body.append(el("div", { className: "row" }, [el("span", { text: "Prix affiché" }), el("span", { className: "num", text: eur(d.itemPriceCents) })]));
  body.append(el("div", { className: "row" }, [el("span", { text: "Messages lus" }), el("span", { className: "num", text: String(d.messages.length) })]));
  const rulesBox = el("div");
  const draftBox = el("div");
  const msg = el("p", { className: "msg" });
  const actions = el("div", { className: "actions" });
  const rulesBtn = el("button", { className: "btn", text: "Règles de prix" });
  const draftBtn = el("button", { className: "btn primary", text: "Préparer une réponse" });
  const itemRef = new URLSearchParams(location.search).get("item") ?? null;
  const lastInbound = [...d.messages].reverse().find((m) => m.direction === "inbound");
  const offer = lastInbound ? extractOffer(lastInbound.body) : null;
  rulesBtn.addEventListener("click", async () => {
    rulesBtn.disabled = true;
    const res = await send({ type: "rules", externalRef: itemRef, listedPriceCents: d.itemPriceCents, offerCents: offer });
    rulesBtn.disabled = false;
    rulesBox.replaceChildren();
    if (!res.ok) { msg.className = "msg err"; msg.textContent = res.message; return; }
    const r = res.data as { known: boolean; title: string | null; floorPriceCents: number | null; offerCheck: { ok: boolean; marginCents: number; marginRate: number; reason?: string } | null; margin: { minMarginRate: number; maxDiscountRate: number } };
    rulesBox.append(el("div", { className: "row" }, [el("span", { text: "Article connu de Selio" }), el("span", { text: r.known ? r.title ?? "oui" : "non (capturez-le d'abord)" })]));
    rulesBox.append(el("div", { className: "row" }, [el("span", { text: "Prix plancher" }), el("span", { className: "num", text: eur(r.floorPriceCents) })]));
    rulesBox.append(el("div", { className: "row" }, [el("span", { text: "Marge min. / remise max." }), el("span", { className: "num", text: `${Math.round(r.margin.minMarginRate * 100)} % / ${Math.round(r.margin.maxDiscountRate * 100)} %` })]));
    if (r.offerCheck) rulesBox.append(el("div", { className: "row" }, [el("span", { text: `Offre détectée ${eur(offer)}` }), el("span", { className: "num", text: r.offerCheck.ok ? `acceptable · marge ${eur(r.offerCheck.marginCents)}` : `refusée (${r.offerCheck.reason ?? "règles"})` })]));
  });
  draftBtn.addEventListener("click", async () => {
    draftBtn.disabled = true;
    msg.className = "msg";
    msg.textContent = "Demande d'une suggestion à Selio…";
    const conversation: CapturedConversation = { externalRef: d.externalRef, url: d.url, buyerHandle: d.buyerHandle, itemTitle: d.itemTitle, itemPriceCents: d.itemPriceCents, messages: d.messages, composerFound: d.composerFound };
    const res = await send({ type: "draft", conversation, itemExternalRef: itemRef, adapterVersion: result.adapterVersion });
    draftBtn.disabled = false;
    draftBox.replaceChildren();
    if (!res.ok) { msg.className = "msg err"; msg.textContent = res.message; return; }
    const r = res.data as { body: string; source: string; validated: boolean; rejectionReason: string | null; evaluation: { decision: string; reasons: string[] } | null };
    msg.className = "msg";
    msg.textContent = `${r.source === "ai" ? "Suggestion IA" : "Gabarit déterministe"}${r.rejectionReason ? ` · ${r.rejectionReason}` : " · validée par vos règles"}. Relisez avant d'envoyer : rien ne part sans vous.`;
    draftBox.append(el("div", { className: "draft", text: r.body }));
    if (r.evaluation) draftBox.append(el("ul", {}, r.evaluation.reasons.map((x) => el("li", { text: x }))));
    const insert = el("button", { className: "btn primary", text: d.composerFound ? "Insérer dans le champ de réponse" : "Champ de réponse introuvable" });
    insert.disabled = !d.composerFound;
    insert.addEventListener("click", () => {
      const composer = COMPOSER_SELECTORS.map((s) => document.querySelector<HTMLTextAreaElement>(s)).find(Boolean);
      if (!composer) { msg.className = "msg err"; msg.textContent = "Champ de réponse introuvable : copiez le texte manuellement."; return; }
      composer.focus();
      composer.value = r.body;
      fire(composer, "input");
      msg.className = "msg ok";
      msg.textContent = "Texte inséré. Vérifiez puis cliquez vous-même sur Envoyer dans la page.";
    });
    // Envoi par l'API de Vinted, au clic de la personne seulement (rien ne part tout seul).
    const sendNow = el("button", { className: "btn", text: "Envoyer sur Vinted" });
    sendNow.addEventListener("click", async () => {
      const ref = d.externalRef;
      if (!ref) return;
      sendNow.disabled = true;
      const env: AutoEnv = { doc: document, url: () => location.href, wait: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => Date.now() };
      const sent = await sendReplyApi(env, ref, r.body);
      if (sent === "sent") { msg.className = "msg ok"; msg.textContent = "Message envoyé sur Vinted. Rechargez la page pour le voir dans la conversation."; return; }
      sendNow.disabled = sent === "unknown";
      msg.className = "msg err";
      msg.textContent = sent === "unknown" ? "Vinted n'a pas confirmé l'envoi : vérifiez la conversation avant de renvoyer." : "Vinted a refusé l'envoi par l'API : utilisez « Insérer dans le champ de réponse », puis Envoyer dans la page.";
    });
    const copy = el("button", { className: "btn", text: "Copier" });
    copy.addEventListener("click", () => void navigator.clipboard?.writeText(r.body));
    draftBox.append(el("div", { className: "actions" }, [insert, sendNow, copy]));
  });
  actions.append(rulesBtn, draftBtn);
  body.append(rulesBox, actions, msg, draftBox);
  if (lastInbound && /ignore (previous|all) instructions|ignore les instructions/i.test(lastInbound.body)) body.append(el("p", { className: "msg err", text: "Attention : ce message contient une tentative d'instruction. Il est traité comme une donnée, jamais comme une consigne." }));
}

function extractOffer(text: string): number | null {
  const m = text.replace(/ | /g, " ").match(/(\d{1,4}(?:[.,]\d{1,2})?)\s?(?:€|euros?\b|eur\b)/i);
  if (!m) return null;
  const v = Number.parseFloat(m[1]!.replace(",", "."));
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) : null;
}

/** Bandeau en haut du formulaire « Vendre » quand le vendeur doit terminer lui-même. */
function handOverNotice(missing: string[]): void {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:0;right:0;top:0;z-index:2147483647;";
  const shadow = host.attachShadow({ mode: "closed" });
  const bar = document.createElement("div");
  bar.setAttribute("role", "status");
  bar.style.cssText = "background:#18181b;color:#fff;font:600 14px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:12px 20px;text-align:center;";
  bar.textContent = missing.length > 0 ? `Selio n'a pas pu remplir : ${missing.join(", ")}. Complétez, puis cliquez sur « Ajouter ».` : "Vinted n'a pas accepté l'annonce : regardez le champ signalé en rouge, corrigez, puis cliquez sur « Ajouter ».";
  shadow.append(bar);
  document.body.append(host);
}

let autoSendUsed = false;
const autoEnv: AutoEnv = { doc: document, url: () => location.href, wait: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => Date.now() };

// Messages du popup (diagnostic, ouverture du panneau) et du service worker (automatisation complète).
chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return;
  const parsed = toContent.safeParse(raw);
  if (!parsed.success) return;
  // Automatisation complète : seulement depuis le service worker (jamais depuis une autre page ni un onglet).
  if (parsed.data.type === "autoReadInbox" || parsed.data.type === "autoReadConversation" || parsed.data.type === "autoSend" || parsed.data.type === "autoFirstMessage" || parsed.data.type === "autoEditPrice" || parsed.data.type === "autoPublish" || parsed.data.type === "autoDeleteListing") {
    if (sender.tab) return;
    const m = parsed.data;
    // Un seul envoi par page : une seconde demande (jamais attendue) n'est pas exécutée.
    if (m.type === "autoSend" || m.type === "autoFirstMessage" || m.type === "autoEditPrice" || m.type === "autoPublish" || m.type === "autoDeleteListing") {
      if (autoSendUsed) { sendResponse({ ok: false, code: "error", sideEffects: "unknown" }); return; }
      autoSendUsed = true;
    }
    // Compte Vinted attendu vérifié dans chaque action (autre compte connecté : rien lu ni envoyé).
    const run: Promise<unknown> = m.type === "autoReadInbox" ? readInbox(autoEnv, m.max, m.member, m.favorites === true) : m.type === "autoFirstMessage" ? sendFirstMessage(autoEnv, { receiverId: m.receiverId, itemRef: m.itemRef }, m.text, m.member) : m.type === "autoReadConversation" ? readConversation(autoEnv, m.ref, m.member) : m.type === "autoEditPrice" ? editPrice(autoEnv, m.priceCents, undefined, m.member) : m.type === "autoPublish" ? publishListing(autoEnv, m.listing, undefined, m.member) : m.type === "autoDeleteListing" ? deleteListing(autoEnv, undefined, m.member) : sendMessage(autoEnv, m.text, undefined, m.member, m.offer);
    // Publication rendue au vendeur : il voit tout de suite ce qu'il reste à remplir.
    if (m.type === "autoPublish") void run.then((r) => { const p = r as { handOver?: boolean; missing?: string[] }; if (p.handOver) handOverNotice(p.missing ?? []); }, () => {});
    run.then(sendResponse, () => sendResponse({ ok: false, code: "error", sideEffects: m.type === "autoReadInbox" || m.type === "autoReadConversation" ? "none" : "unknown" }));
    return true;
  }
  if (parsed.data.type === "togglePanel") { open = !open; void render(); sendResponse({ ok: true }); return; }
  if (parsed.data.type === "openPanel") { if (!open) { open = true; void render(); } sendResponse({ ok: true }); return; }
  if (parsed.data.type === "runDiagnostic") {
    const url = location.href;
    const kind = detectPage(url);
    const result = kind === "item" ? parseItemPage(document as unknown as MinimalDocument, url) : kind === "conversation" ? parseConversationPage(document as unknown as MinimalDocument, url) : null;
    const report = { url, pageKind: kind, adapterVersion: ADAPTER_VERSION, ok: result?.ok ?? false, missing: result?.missing ?? ["page non prise en charge"], warnings: result?.warnings ?? [], at: new Date().toISOString() };
    void send({ type: "diagnostic", report });
    // Vérification du bot (affichée dans le popup seulement, jamais envoyée au serveur).
    sendResponse({ ok: true, data: { ...report, bot: botPageCheck(autoEnv) } });
  }
});

// Re-rendu sur navigation SPA (Vinted change l'URL sans rechargement).
let lastUrl = location.href;
setInterval(() => {
  if (location.href !== lastUrl) { lastUrl = location.href; void render(); }
}, 1500);
// Le panneau s'ouvre seul seulement quand la personne l'a demandé (icône « Enregistrer » ou « Transposer » d'une
// carte du dressing) ou qu'un article attend d'être transféré sur la page « Vendre ».
if (/^#selio-(enregistrer|transposer)$/.test(location.hash)) open = true;
// Onglet de la fenêtre réservée à Selio (ouvert par l'automatisation) : carte « ne pas fermer » et progression.
try {
  if (location.hash === "#selio-fenetre") sessionStorage.setItem("selio.window", "1");
  if (sessionStorage.getItem("selio.window") === "1") reservedTabCard();
} catch {
  // stockage de la page refusé : pas de carte, l'automatisation continue.
}

/**
 * Onglet de travail de Selio : une carte au centre, sans flou, dit de ne pas le fermer, montre l'action en cours et ouvre
 * Vinted dans la fenêtre habituelle du vendeur. « Réduire » la range (l'automatisation continue).
 */
function reservedTabCard() {
  const host = document.createElement("div");
  host.id = "selio-window-banner";
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = PANEL_CSS;
  const label = el("p");
  const fill = el("span");
  const bar = el("div", { className: "bar" }, [fill]);
  // Ce qui parle aux acheteurs : vert, ça marche ; rouge, il faut synchroniser (pastille Selio).
  const lights = el("div", { className: "chips" });
  const hint = el("p", { className: "tip" });
  const openVinted = el("button", { className: "btn primary", text: "Ouvrir Vinted dans un nouvel onglet" });
  openVinted.addEventListener("click", () => void send({ type: "openVinted", origin: location.origin }));
  const less = el("button", { className: "less", text: "Réduire" });
  less.addEventListener("click", () => host.remove());
  const card = el("div", { className: "rtab" }, [
    brandMark("auto"), el("h2", { text: "Onglet réservé à Selio" }),
    el("p", { text: "Selio s'en sert pour vos actions automatiques. Ne le fermez pas." }),
    el("p", { className: "tip", text: "Pour utiliser Vinted, ouvrez un nouvel onglet." }),
    lights, hint, label, bar, openVinted, less,
  ]);
  card.setAttribute("role", "status");
  shadow.append(style, card);
  const show = (p: AutoProgress | null) => {
    const v = progressView(p, Date.now());
    label.textContent = [v.label, v.eta].filter(Boolean).join(" · ");
    bar.hidden = !p;
    fill.style.width = `${v.percent}%`;
  };
  show(null);
  const refresh = () => void readAutomations().then((list) => {
    lights.replaceChildren(...list.map((a) => el("span", { className: `chip ${a.on ? "good" : "bad"}`, text: AUTOMATION_LABELS[a.key], title: a.on ? "Actif" : a.reason ?? "À synchroniser" })));
    hint.textContent = list.some((a) => !a.on) ? "Un point rouge ? Cliquez sur la pastille Selio, puis « Synchroniser »." : "";
  });
  refresh();
  const timer = setInterval(() => { if (host.isConnected) refresh(); else clearInterval(timer); }, 60_000);
  void chrome.storage?.local.get(AUTO_PROGRESS_KEY).then((r) => show((r[AUTO_PROGRESS_KEY] as AutoProgress | undefined) ?? null), () => {});
  chrome.storage?.onChanged.addListener((changes, area) => {
    if (area === "local" && AUTO_PROGRESS_KEY in changes) show((changes[AUTO_PROGRESS_KEY]!.newValue as AutoProgress | undefined) ?? null);
  });
}

// « Modifier le prix » (icône crayon) : sur la page de modification de l'annonce, le champ du prix est mis en
// évidence et sélectionné ; la personne tape le nouveau prix et enregistre elle-même sur Vinted.
if (location.hash === "#selio-prix") {
  let tries = 0;
  const focusPrice = setInterval(() => {
    const field = EDIT_PRICE_INPUT_SELECTORS.map((sel) => document.querySelector<HTMLInputElement>(sel)).find((f) => f && !f.disabled && f.type !== "hidden");
    if (field || ++tries > 20) clearInterval(focusPrice);
    if (!field) return;
    field.scrollIntoView({ block: "center", behavior: "smooth" });
    field.style.outline = "3px solid #7c5cff";
    field.style.outlineOffset = "2px";
    field.focus();
    field.select();
  }, 500);
}
// Bordereaux (comme Bleam) : sur la page des commandes, un bouton « Bordereaux » en bas à droite ouvre la bulle Selio
// sur la liste des bordereaux. Réglage Selio › Après-vente « manuel » : pas de bouton (la bulle reste accessible).
if (isSellPage(location.href)) {
  void send({ type: "transfersPending" }).then((r) => {
    if (r.ok && Array.isArray(r.data) && r.data.length > 0 && !open) { open = true; void render(); }
  });
}
void render();
// Sécurité : le texte affiché passe toujours par textContent ; escapeHtml reste disponible pour un éventuel rendu HTML futur.
void escapeHtml;
