import {
  SELL_FORM_SELECTORS, WARDROBE_ITEM_LINK_SELECTORS, findShippingLabelLinks, isSellPage, itemSellerMemberId, parseCurrentMember, parseCurrentUserApi, parseFavoriteNotificationsApi, parseFavoriteNotifications, parseItemPage, toolsPageDiagnostic, vintedApiOrigin, wardrobeMemberId,
  TOOLS_ADAPTER_VERSION, type CurrentMember, type FavoriteNotification, type MinimalDocument,
} from "@selio/connectors/vinted-adapter";
import { vintedHeaders } from "./vinted-headers";
import { PANEL_CSS } from "./panel-css";
import { brandMark, el, eur, fillField, icon, send } from "./dom-helpers";
import type { ListingFields, TransferItem } from "../shared/messages";
import { SYNC_EVERY_MS, syncWardrobe } from "./wardrobe-sync";
import { fetchLabels, isOrdersPage, lastLabelStatus, pageLabelEnv } from "./labels";
import { isLabelUrl, type APP_PATHS } from "../shared/messages";

/**
 * Outils Selio sur les pages Vinted (extension 0.3.0) — EXPÉRIMENTAL : construits sur des pages synthétiques, la
 * structure réelle de Vinted n'a pas été observée. Règles :
 * - lecture de la page affichée seulement (aucune requête vers Vinted, aucun cookie) ;
 * - aucun clic sur un bouton de Vinted : pré-remplir un formulaire, ouvrir un lien de bordereau, rien de plus, et
 *   toujours au clic de la personne ;
 * - tout envoi (relance d'un favori) passe par la file décidée par le serveur ; republier ou changer un prix sur
 *   Vinted est une action lourde, enregistrée dans Selio et « en attente d'activation » tant que le serveur ne
 *   l'autorise pas ;
 * - structure non reconnue : diagnostic de structure seulement (compteurs), jamais de texte de la page.
 */

export interface VintedAccount { connectionId: string; label: string; handle: string | null; memberId: string | null; usage: string; status: string }
export interface ToolsContext { member: CurrentMember; account: VintedAccount | null }

const doc = () => document as unknown as MinimalDocument;
const HOSTS = ["www.vinted.fr", "www.vinted.be", "www.vinted.com"] as const;

function msg(text: string, tone: "" | "ok" | "err" | "warn" = ""): HTMLParagraphElement {
  return el("p", { className: tone ? `msg ${tone}` : "msg", text });
}
function setMsg(p: HTMLElement, text: string, tone: "" | "ok" | "err" | "warn" = "") {
  p.className = tone ? `msg ${tone}` : "msg";
  p.textContent = text;
}
function button(text: string, cls = "btn"): HTMLButtonElement {
  const b = el("button", { className: cls, text });
  b.type = "button";
  return b;
}

/** Diagnostic de structure (aucun texte de la page) envoyé à l'historique des options. */
function reportStructure(pageKind: string, missing: string[]) {
  const d = toolsPageDiagnostic(doc());
  const warnings = Object.entries(d).map(([k, v]) => `${k}=${v}`.slice(0, 200)).slice(0, 10);
  void send({ type: "diagnostic", report: { url: location.origin + location.pathname, pageKind, adapterVersion: TOOLS_ADAPTER_VERSION, ok: false, missing, warnings, at: new Date().toISOString() } });
}

export function matchAccount(list: VintedAccount[], member: CurrentMember): VintedAccount | null {
  if (member.state !== "logged_in") return null;
  const h = member.handle.toLowerCase();
  return list.find((a) => member.memberId && a.memberId === member.memberId) ?? list.find((a) => (!member.memberId || !a.memberId) && ((a.handle ?? "").toLowerCase() === h || a.label.toLowerCase() === h)) ?? null;
}

// ---------------------------------------------------------------- compte Vinted en un clic

/**
 * Compte Vinted connecté : d'abord l'API de Vinted (`/api/v2/users/current`, session déjà ouverte, rien n'est envoyé à
 * Selio), sinon la page. Gardé 5 minutes par onglet : pas un appel à chaque rendu.
 */
let memberCache: { at: number; member: CurrentMember } | null = null;
export async function currentMember(): Promise<CurrentMember> {
  if (memberCache && Date.now() - memberCache.at < 300_000 && memberCache.member.state === "logged_in") return memberCache.member;
  let member: CurrentMember | null = null;
  try {
    if (typeof window.fetch === "function") {
      const r = await window.fetch(`${location.origin}/api/v2/users/current`, { credentials: "include", headers: vintedHeaders(document, `${location.origin}/api/v2/users/current`) });
      member = parseCurrentUserApi(r.status, /json/i.test(r.headers?.get?.("content-type") ?? "") ? await r.text() : "");
    }
  } catch {
    member = null;
  }
  if (!member || member.state !== "logged_in") {
    const shown = parseCurrentMember(doc());
    if (shown.state === "logged_in" || !member) member = shown;
  }
  memberCache = { at: Date.now(), member };
  return member;
}

/**
 * Pastille du bouton Selio : le compte Vinted connecté sur la page est-il relié à Selio ? Réponse lue dans le
 * stockage local de l'extension (dernière liste des comptes reçue de Selio) : aucun appel réseau, rien de la page
 * ne sort. Liste encore jamais chargée : « non relié » jusqu'à la première ouverture du panneau.
 */
export async function accountLinked(): Promise<boolean> {
  const member = await currentMember();
  if (member.state !== "logged_in") return false;
  const r = await send({ type: "linkState" });
  if (!r.ok) return false;
  const d = r.data as { paired?: boolean; accounts?: unknown } | null;
  if (!d?.paired) return false;
  const found = matchAccount(listOf<VintedAccount>(d.accounts), member);
  return Boolean(found && found.status !== "disconnected");
}

/** Section « Compte Vinted » : rien n'est demandé si le compte est déjà relié. */
export async function renderAccount(body: HTMLElement): Promise<ToolsContext> {
  const box = el("section", { className: "sec" });
  body.append(box);
  const member = await currentMember();
  if (member.state === "logged_out") {
    box.append(msg("Connectez-vous d'abord à Vinted : Selio relie le compte connecté dans ce navigateur.", "warn"));
    return { member, account: null };
  }
  if (member.state === "unknown") {
    reportStructure("account", ["member"]);
    const ctx = renderManualLink(box, member);
    // Vinted peut afficher le menu du compte après le chargement : nouvelles lectures en arrière-plan ; dès que le
    // compte est reconnu, la saisie du pseudo laisse place à la connexion en un clic (retour d'Ibrahim).
    let tries = 0;
    const retry = setInterval(() => {
      const again = parseCurrentMember(doc());
      if (again.state === "logged_in" || ++tries >= 6 || !box.isConnected) {
        clearInterval(retry);
        if (again.state === "logged_in" && box.isConnected && !ctx.account) {
          box.remove();
          void renderAccount(body);
        }
      }
    }, 1000);
    return ctx;
  }
  const res = await send({ type: "vintedAccounts" });
  if (!res.ok) {
    box.append(msg(res.message, "err"));
    return { member, account: null };
  }
  const found = matchAccount(listOf<VintedAccount>(res.data), member);
  if (found && found.status !== "disconnected") {
    box.append(msg(`Compte @${member.handle} relié à Selio.`, "ok"));
    return { member, account: found };
  }
  const host = HOSTS.find((h) => h === location.hostname);
  box.append(el("p", { className: "title", text: "Relier votre compte Vinted" }), msg(`Compte ouvert dans ce navigateur : @${member.handle}. Aucun mot de passe demandé.`));
  const yes = button(`Relier @${member.handle}`, "btn primary");
  const out = msg("");
  const ctx: ToolsContext = { member, account: null };
  yes.addEventListener("click", async () => {
    if (!host) return setMsg(out, "Ce site Vinted n'est pas encore pris en charge.", "err");
    yes.disabled = true;
    setMsg(out, "Liaison en cours…");
    const r = await send({ type: "linkVintedAccount", memberId: member.memberId, handle: member.handle, host });
    if (!r.ok) {
      yes.disabled = false;
      return setMsg(out, r.message, "err");
    }
    ctx.account = (r.data as { account: VintedAccount }).account;
    yes.remove();
    setMsg(out, "C'est fait : compte relié.", "ok");
  });
  box.append(el("div", { className: "actions" }, [yes]), out);
  return ctx;
}

/**
 * Repli : le compte connecté n'a pas été reconnu sur la page. Le vendeur tape son pseudo Vinted (celui de son
 * profil) et le relie lui-même ; rien n'est lu ni envoyé à Vinted.
 */
function renderManualLink(box: HTMLElement, member: CurrentMember): ToolsContext {
  const ctx: ToolsContext = { member, account: null };
  box.append(
    el("p", { className: "title", text: "Relier votre compte Vinted" }),
    msg("Selio ne voit pas quel compte est ouvert sur cette page. Tapez votre pseudo Vinted, ou ouvrez votre profil Vinted pour que Selio le lise :"),
  );
  const input = document.createElement("input");
  input.type = "text";
  input.maxLength = 60;
  input.placeholder = "Votre pseudo Vinted";
  input.setAttribute("aria-label", "Votre pseudo Vinted");
  input.className = "input";
  const go = button("Relier ce compte", "btn primary");
  const out = msg("");
  go.addEventListener("click", async () => {
    const handle = input.value.trim().replace(/^@+/, "");
    const host = HOSTS.find((h) => h === location.hostname);
    if (!host) return setMsg(out, "Ce site Vinted n'est pas encore pris en charge.", "err");
    if (!/^[\p{L}\p{N}._-]{2,60}$/u.test(handle)) return setMsg(out, "Pseudo non valide. Lettres, chiffres, point, tiret et tiret bas seulement.", "err");
    go.disabled = true;
    setMsg(out, "Liaison en cours…");
    const r = await send({ type: "linkVintedAccount", memberId: null, handle, host });
    if (!r.ok) {
      go.disabled = false;
      return setMsg(out, r.message, "err");
    }
    ctx.account = (r.data as { account: VintedAccount }).account;
    go.remove();
    input.disabled = true;
    setMsg(out, `C'est fait : @${handle} est relié.`, "ok");
  });
  box.append(input, el("div", { className: "actions" }, [go]), out);
  return ctx;
}

// ---------------------------------------------------------------- messages aux favoris

/** Favoris lus par l'API des notifications (gardés 3 minutes : pas un appel à chaque ouverture du panneau). */
let favoritesCache: { at: number; list: FavoriteNotification[] } | null = null;

async function favoritesFromApi(): Promise<FavoriteNotification[]> {
  if (favoritesCache && Date.now() - favoritesCache.at < 180_000) return favoritesCache.list;
  const W = window;
  if (typeof W.fetch !== "function") return [];
  try {
    const url = `${vintedApiOrigin(location.href)}/inbox-notifications/v1/notifications?page=1&per_page=100&mark_as_read=false`;
    const r = await W.fetch(url, { credentials: "include", headers: vintedHeaders(document, url) });
    if (!r.ok || !/json/i.test(r.headers?.get?.("content-type") ?? "")) return [];
    const list = parseFavoriteNotificationsApi(await r.text()) ?? [];
    favoritesCache = { at: Date.now(), list };
    return list;
  } catch {
    return [];
  }
}

/** Messages aux favoris : notifications affichées sur la page, sinon (compte relié) celles de l'API Vinted. */
export function renderFavorites(body: HTMLElement, ctx: ToolsContext): void {
  const shown = parseFavoriteNotifications(doc());
  if (shown.length > 0) return favoritesBox(body, ctx, shown);
  if (!ctx.account || !/^\/(?:notifications|inbox)?\/?$/.test(location.pathname)) return;
  void favoritesFromApi().then((list) => {
    if (list.length > 0 && body.isConnected) favoritesBox(body, ctx, list);
  });
}

function favoritesBox(body: HTMLElement, ctx: ToolsContext, list: FavoriteNotification[]): void {
  const box = el("section", { className: "sec" }, [el("p", { className: "title", text: `Messages aux favoris (${list.length})` })]);
  if (!ctx.account) box.append(msg("Reliez d'abord ce compte Vinted à Selio pour relancer.", "warn"));
  for (const n of list) {
    const out = msg("");
    const relance = button("Relancer");
    relance.disabled = !ctx.account;
    relance.addEventListener("click", async () => {
      if (!ctx.account) return;
      relance.disabled = true;
      setMsg(out, "Demande à Selio…");
      const r = await send({ type: "favoritesRelance", connectionId: ctx.account.connectionId, buyerHandle: n.buyerHandle, buyerMemberId: n.buyerMemberId, itemExternalRef: n.itemExternalRef, itemTitle: n.itemTitle });
      if (!r.ok) {
        relance.disabled = false;
        return setMsg(out, r.message, "err");
      }
      const d = r.data as { status: string; message: string; text: string | null };
      setMsg(out, d.message, d.status === "queued" ? "ok" : "warn");
      if (d.text) {
        const copy = button("Copier le message");
        copy.addEventListener("click", () => void navigator.clipboard?.writeText(d.text!));
        out.after(el("div", { className: "draft", text: d.text }), copy);
      }
    });
    box.append(el("div", { className: "row" }, [el("span", { text: `${n.buyerHandle} · ${n.itemTitle ?? "article"}` }), relance]), out);
  }
  box.append(msg("Le texte vient de vos réglages (Automatisation › Favoris). L'envoi passe par l'automatisation complète, au rythme décidé par Selio."));
  body.append(box);
}

// ---------------------------------------------------------------- bordereaux

export function renderLabels(body: HTMLElement): void {
  if (!isOrdersPage(location.href)) {
    // Ancienne page de commande avec ses liens de bordereau dans la page : un clic, un onglet.
    const links = findShippingLabelLinks(doc(), location.href);
    if (links.length === 0) return;
    const out = msg(`${links.length} bordereau(x) sur cette page.`);
    const all = button(`Ouvrir les ${links.length} bordereau(x)`, "btn primary");
    all.addEventListener("click", async () => {
      all.disabled = true;
      const r = await send({ type: "openLabels", urls: links.map((l) => l.url).filter(isLabelUrl).slice(0, 30) });
      setMsg(out, r.ok ? "Page « Bordereaux à imprimer » ouverte : un clic les imprime tous." : r.message, r.ok ? "ok" : "err");
    });
    body.append(el("section", { className: "sec" }, [el("p", { className: "title", text: "Bordereaux" }), el("div", { className: "actions" }, [all]), out]));
    return;
  }
  const sec = el("section", { className: "sec" }, [el("p", { className: "title", text: "Bordereaux à imprimer" })]);
  const out = msg("Recherche de vos ventes à expédier…");
  sec.append(out);
  body.append(sec);
  void fetchLabels(location.origin, pageLabelEnv()).then((orders) => {
    if (!sec.isConnected) return;
    if (!orders) return setMsg(out, `Vinted n'a pas répondu${lastLabelStatus ? ` (code ${lastLabelStatus})` : ""} : actualisez la page dans un instant. Si ça persiste, envoyez ce code à Selio.`, "warn");
    if (orders.length === 0) return setMsg(out, "Aucune vente à expédier pour le moment.", "ok");
    const ready = orders.filter((o) => o.labelUrl);
    const waiting = orders.length - ready.length;
    setMsg(out, `${orders.length} vente(s) à expédier : ${ready.length} bordereau(x) prêt(s)${waiting ? `, ${waiting} à commander sur Vinted (choix du point de dépôt)` : ""}.`, "ok");
    const picked = new Set(ready.map((o) => o.transactionId));
    const rows = el("div", { className: "rows" });
    for (const o of orders) {
      const box = el("input") as HTMLInputElement;
      box.type = "checkbox";
      box.checked = Boolean(o.labelUrl);
      box.disabled = !o.labelUrl;
      box.setAttribute("aria-label", o.title);
      box.addEventListener("change", () => { if (box.checked) picked.add(o.transactionId); else picked.delete(o.transactionId); go.textContent = label(); go.disabled = picked.size === 0; });
      const line = el("label", { className: "row" }, [box, el("span", { text: o.title }), el("span", { className: "num", text: o.labelUrl ? "prêt" : "à commander" })]);
      rows.append(line);
    }
    const label = () => `Imprimer ${picked.size} bordereau${picked.size > 1 ? "x" : ""}`;
    const go = button(label(), "btn primary");
    go.disabled = picked.size === 0;
    go.addEventListener("click", async () => {
      const urls = orders.filter((o) => picked.has(o.transactionId) && o.labelUrl).map((o) => o.labelUrl!).filter(isLabelUrl).slice(0, 30);
      if (urls.length === 0) return setMsg(out, "Aucun lien de bordereau valide reçu de Vinted : ouvrez la commande sur Vinted pour l'imprimer.", "warn");
      go.disabled = true;
      const r = await send({ type: "openLabels", urls });
      setMsg(out, r.ok ? `Page « Bordereaux à imprimer » ouverte : ${urls.length} bordereau(x) imprimés d'un clic.` : r.message, r.ok ? "ok" : "err");
      go.disabled = false;
    });
    sec.append(rows, el("div", { className: "actions" }, [go]));
  });
}

// ---------------------------------------------------------------- transfert vers un autre compte

interface PickableAccount { connectionId: string; label: string; handle: string | null }

/** Nom affiché d'un compte Vinted relié : son nom dans Selio, sinon son pseudo. */
function accountName(a: PickableAccount): string {
  return a.label.trim() || (a.handle ? `@${a.handle}` : "Compte Vinted");
}

/**
 * Écran « Vers quel compte ? » (retour d'Ibrahim et Elias, 20 décembre) : un carré par compte Vinted relié, sauf celui de
 * l'annonce. Un clic choisit le compte de destination.
 */
function accountPicker(ctx: ToolsContext | null, onPick: (a: PickableAccount) => void): HTMLElement {
  const box = el("div", { className: "acc-grid" });
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Compte de destination");
  box.append(msg("Chargement de vos comptes…"));
  void send({ type: "vintedAccounts" }).then((r) => {
    box.replaceChildren();
    if (!r.ok) { box.append(msg(r.message, "err")); return; }
    const others = listOf<PickableAccount>(r.data).filter((a) => a && a.connectionId && a.connectionId !== ctx?.account?.connectionId);
    if (others.length === 0) { box.append(msg("Aucun autre compte Vinted relié. Ajoutez-le dans Selio › Comptes Vinted, puis revenez ici.", "warn")); return; }
    for (const a of others) {
      const b = el("button", { className: "acc" }) as HTMLButtonElement;
      b.type = "button";
      const name = accountName(a);
      b.append(el("span", { className: "acc-i", text: name.replace(/^@/, "").slice(0, 1).toUpperCase() }), el("span", { className: "acc-n", text: name }));
      if (a.handle && a.label.trim()) b.append(el("span", { className: "acc-h", text: `@${a.handle}` }));
      b.addEventListener("click", () => {
        for (const x of box.querySelectorAll(".acc")) x.classList.remove("on");
        b.classList.add("on");
        onPick(a);
      });
      box.append(b);
    }
  });
  return box;
}

function capturedTransfer(ctx: ToolsContext): TransferItem | null {
  const r = parseItemPage(doc(), location.href);
  if (!r.ok || !r.data) return null;
  const d = r.data;
  return { sourceConnectionId: ctx.account?.connectionId ?? null, sourceMemberId: ctx.member.state === "logged_in" ? ctx.member.memberId : null, targetConnectionId: null, externalRef: d.externalRef, url: d.url, title: d.title, description: d.description, priceCents: d.priceCents, brand: d.brand, size: d.size, condition: d.condition, photoUrls: d.photoUrls.filter((u) => u.startsWith("https://")).slice(0, 20) };
}

function capturedListing(ctx: ToolsContext): ListingFields | null {
  const t = capturedTransfer(ctx);
  if (!t || !t.externalRef) return null;
  return { externalRef: t.externalRef, url: t.url, title: t.title, description: t.description, priceCents: t.priceCents, brand: t.brand, size: t.size, condition: t.condition, connectionId: ctx.account?.connectionId ?? null };
}

/** Annonce affichée : la sienne (vendeur = membre connecté), une autre, ou inconnu. */
export function ownItem(ctx: ToolsContext): boolean | null {
  if (ctx.member.state !== "logged_in" || !ctx.member.memberId) return null;
  const seller = itemSellerMemberId(doc());
  return seller === null ? null : seller === ctx.member.memberId;
}

/** Page « Vendre » : article à transférer proposé, formulaire pré-rempli au clic (la personne publie elle-même). */
export async function renderSellPrefill(body: HTMLElement, ctx: ToolsContext): Promise<boolean> {
  if (!isSellPage(location.href)) return false;
  const res = await send({ type: "transfersPending" });
  if (!res.ok) return false;
  const all = listOf<{ id: string; title: string; description: string; priceCents: number | null; brand: string | null; size: string | null; condition: string | null; photoUrls: string[]; sourceMemberId: string | null; targetConnectionId?: string | null }>(res.data);
  // Seulement les articles destinés au compte connecté (ou sans compte choisi).
  const here = ctx.account?.connectionId ?? null;
  const list = all.filter((x) => !x.targetConnectionId || x.targetConnectionId === here);
  const t = list[0];
  if (!t) {
    if (all.length === 0) return false;
    const names = new Map((await send({ type: "linkState" }).then((r) => (r.ok ? listOf<PickableAccount>((r.data as { accounts?: unknown }).accounts) : []))).map((a) => [a.connectionId, accountName(a)]));
    const forWho = [...new Set(all.map((x) => names.get(x.targetConnectionId ?? "") ?? "un autre compte"))].join(", ");
    body.append(el("section", { className: "sec" }, [msg(`${all.length} article(s) à transposer, prévu(s) pour : ${forWho}. Connectez-vous à ce compte sur Vinted pour les publier.`, "warn")]));
    return true;
  }
  const box = el("section", { className: "sec" }, [el("p", { className: "title", text: `Article à transférer : ${t.title}` })]);
  const memberId = ctx.member.state === "logged_in" ? ctx.member.memberId : null;
  if (memberId && t.sourceMemberId === memberId) box.append(msg("Vous êtes connecté au même compte que l'annonce d'origine : connectez-vous à l'autre compte Vinted.", "warn"));
  const out = msg("");
  const fill = button("Pré-remplir le formulaire", "btn primary");
  fill.addEventListener("click", () => {
    const values: Record<keyof typeof SELL_FORM_SELECTORS, string> = { title: t.title, description: t.description, price: t.priceCents !== null ? (t.priceCents / 100).toFixed(2).replace(".", ",") : "" };
    const done: string[] = [];
    for (const key of Object.keys(SELL_FORM_SELECTORS) as (keyof typeof SELL_FORM_SELECTORS)[]) {
      const field = SELL_FORM_SELECTORS[key].map((s) => document.querySelector<HTMLInputElement | HTMLTextAreaElement>(s)).find((f) => f && (f.tagName === "INPUT" || f.tagName === "TEXTAREA"));
      if (field && values[key]) {
        fillField(field, values[key]);
        done.push(key === "title" ? "titre" : key === "description" ? "description" : "prix");
      }
    }
    if (done.length === 0) {
      reportStructure("sell", ["title", "description", "price"]);
      return setMsg(out, "Formulaire non reconnu : copiez les champs à la main.", "err");
    }
    setMsg(out, `Rempli : ${done.join(", ")}. Complétez marque${t.brand ? ` (${t.brand})` : ""}, taille${t.size ? ` (${t.size})` : ""}, état et photos, puis publiez vous-même.`, "ok");
  });
  const doneBtn = button("Marquer comme transféré");
  doneBtn.addEventListener("click", async () => {
    const r = await send({ type: "transferClose", id: t.id, outcome: "done", targetMemberId: memberId });
    setMsg(out, r.ok ? "Transfert terminé dans Selio." : r.message, r.ok ? "ok" : "err");
    if (r.ok) doneBtn.disabled = true;
  });
  box.append(el("div", { className: "actions" }, [fill, doneBtn]), out);
  if (t.photoUrls.length) {
    box.append(msg(`Photos : elles ne sont pas copiées automatiquement (le navigateur interdit de remplir un champ de fichier). Ouvrez-les, enregistrez-les, puis ajoutez-les (${t.photoUrls.length}).`));
    const photos = el("div", { className: "actions" });
    t.photoUrls.slice(0, 20).forEach((u, i) => {
      const b = button(`Photo ${i + 1}`);
      b.addEventListener("click", () => window.open(u, "_blank", "noopener"));
      photos.append(b);
    });
    box.append(photos);
  }
  body.prepend(box);
  return true;
}

// ---------------------------------------------------------------- actions manuelles d'annonce (dressing intelligent)

type ListingAction = "republish" | "price_up" | "price_down";
/**
 * Changements de prix sur Vinted (hausse, baisse en %) : ouverts (« ouvrir toutes les vannes », D97, 13 décembre 2026 ;
 * même règle que `VINTED_PRICE_CHANGES_OPEN` sur le serveur, qui refuse si elle est refermée). Faits par l'extension en
 * automatisation complète, jamais sous le prix plancher.
 */
const PRICE_ACTIONS_OPEN: boolean = true;
const ACTION_LABELS: Record<ListingAction, string> = { republish: "Republier", price_up: "Hausse de prix", price_down: "Baisse de prix" };

/** Barre d'icônes : Modifier, Republier, Hausse, Baisse, Enregistrer, Transposer, Planifier. Chaque action demande une confirmation. */
export function actionBar(ref: string, opts: { onSave: (() => Promise<string>) | null; onTransfer: ((target: PickableAccount) => Promise<string>) | null; itemUrl: string; ctx?: ToolsContext | null }): HTMLElement {
  const wrap = el("div", { className: "tools" });
  const bar = el("div", { className: "iconbar" });
  const panel = el("div", { className: "confirm" });
  const out = msg("");
  const iconBtn = (name: Parameters<typeof icon>[0], label: string, onClick: () => void) => {
    const b = el("button", { className: "ibtn", title: label });
    b.type = "button";
    b.setAttribute("aria-label", label);
    b.append(icon(name));
    b.addEventListener("click", onClick);
    bar.append(b);
  };
  const run = async (action: ListingAction, percent: number, runAt: string | null) => {
    setMsg(out, "Enregistrement dans Selio…");
    const r = await send({ type: "listingAction", externalRef: ref, action, percent, runAt });
    panel.replaceChildren();
    if (!r.ok) return setMsg(out, r.message, "err");
    const d = r.data as { state: string; message: string; targetPriceCents: number | null };
    setMsg(out, `${d.state === "waiting_activation" ? "En attente d'activation. " : ""}${d.message}${d.targetPriceCents !== null ? ` Prix visé : ${eur(d.targetPriceCents)}.` : ""}`, d.state === "waiting_activation" ? "warn" : "ok");
  };
  const confirmAction = (action: ListingAction) => {
    panel.replaceChildren();
    const pct = el("input");
    pct.type = "number";
    pct.min = "1";
    pct.max = "50";
    pct.value = "10";
    pct.setAttribute("aria-label", "Pourcentage");
    const ok = button(`Confirmer : ${ACTION_LABELS[action]}`, "btn primary");
    ok.addEventListener("click", () => void run(action, Math.min(50, Math.max(1, Math.round(Number(pct.value) || 10))), null));
    panel.append(...(action === "republish" ? [] : [el("label", {}, ["Variation (%) :", pct])]), el("div", { className: "actions" }, [ok]));
  };
  // « Modifier » (retour d'Elias du 11 décembre) : changer le prix à la main, directement sur Vinted. Ouvre la page de
  // modification de l'annonce ; l'extension y met le champ du prix en évidence.
  iconBtn("edit", "Modifier le prix sur Vinted", () => {
    window.location.assign(`${new URL(opts.itemUrl).origin}/items/${ref}/edit#selio-prix`);
  });
  iconBtn("republish", "Republier", () => confirmAction("republish"));
  if (PRICE_ACTIONS_OPEN) {
    iconBtn("price_up", "Hausse de prix", () => confirmAction("price_up"));
    iconBtn("price_down", "Baisse de prix", () => confirmAction("price_down"));
  }
  iconBtn("save", "Enregistrer les modifications de l'annonce", () => {
    if (!opts.onSave) {
      window.location.assign(`${opts.itemUrl}#selio-enregistrer`);
      return;
    }
    panel.replaceChildren();
    const ok = button("Confirmer : enregistrer dans le stock Selio", "btn primary");
    ok.addEventListener("click", async () => {
      ok.disabled = true;
      setMsg(out, await opts.onSave!(), "ok");
      panel.replaceChildren();
    });
    panel.append(el("div", { className: "actions" }, [ok]));
  });
  iconBtn("transfer", "Transposer vers un autre compte", () => {
    if (!opts.onTransfer) {
      window.location.assign(`${opts.itemUrl}#selio-transposer`);
      return;
    }
    panel.replaceChildren();
    let target: PickableAccount | null = null;
    const ok = button("Choisissez un compte", "btn primary");
    ok.disabled = true;
    ok.addEventListener("click", async () => {
      if (!target) return;
      ok.disabled = true;
      setMsg(out, await opts.onTransfer!(target), "ok");
      panel.replaceChildren();
    });
    panel.append(el("p", { className: "title", text: "Vers quel compte ?" }), accountPicker(opts.ctx ?? null, (a) => { target = a; ok.disabled = false; ok.textContent = `Transposer vers ${accountName(a)}`; }), el("div", { className: "actions" }, [ok]));
  });
  iconBtn("schedule", "Planifier", () => {
    panel.replaceChildren();
    const kind = el("select");
    kind.setAttribute("aria-label", "Action");
    for (const a of (Object.keys(ACTION_LABELS) as ListingAction[]).filter((x) => PRICE_ACTIONS_OPEN || x === "republish")) {
      const o = el("option", { text: ACTION_LABELS[a] });
      o.value = a;
      kind.append(o);
    }
    const when = el("input");
    when.type = "datetime-local";
    when.setAttribute("aria-label", "Date");
    const ok = button("Planifier", "btn primary");
    ok.addEventListener("click", () => {
      const t = Date.parse(when.value);
      if (Number.isNaN(t)) return setMsg(out, "Choisissez une date.", "err");
      void run(kind.value as ListingAction, 10, new Date(t).toISOString());
    });
    panel.append(el("div", { className: "actions" }, [kind, when, ok]));
  });
  wrap.append(bar, panel, out);
  return wrap;
}

async function saveListing(ctx: ToolsContext): Promise<string> {
  const listing = capturedListing(ctx);
  if (!listing) return "Annonce non reconnue sur la page : rien n'est enregistré.";
  const r = await send({ type: "listingSync", listing });
  return r.ok ? ((r.data as { created: boolean }).created ? "Annonce ajoutée au stock Selio." : "Modifications de l'annonce enregistrées dans Selio.") : r.message;
}

async function transferListing(ctx: ToolsContext, target: PickableAccount): Promise<string> {
  const captured = capturedTransfer(ctx);
  if (!captured) return "Annonce non reconnue sur la page : rien n'est préparé.";
  const r = await send({ type: "transferCreate", transfer: { ...captured, targetConnectionId: target.connectionId } });
  return r.ok ? `Prêt pour ${accountName(target)} : connectez-vous à ce compte sur Vinted et ouvrez « Vendre », Selio remplira le formulaire.` : r.message;
}

/** Sa propre annonce : barre d'actions dans le panneau (enregistrer et transposer directement). */
export function renderOwnItemTools(body: HTMLElement, ctx: ToolsContext): void {
  const own = ownItem(ctx);
  const ref = /\/items\/(\d{1,20})/.exec(location.pathname)?.[1];
  if (own === false || !ref) return;
  const box = el("section", { className: "sec" }, [el("p", { className: "title", text: "Actions sur votre annonce" })]);
  if (own === null) box.append(msg("Impossible de vérifier que l'annonce est la vôtre : n'utilisez ces actions que sur vos annonces.", "warn"));
  box.append(actionBar(ref, { onSave: () => saveListing(ctx), onTransfer: (target) => transferListing(ctx, target), itemUrl: location.origin + location.pathname, ctx }));
  body.append(box);
}

/**
 * Son propre dressing (retour d'Ibrahim, façon Bleam) : à l'ouverture, Selio s'affiche tout seul sous chaque annonce,
 * enregistre les annonces qu'il ne connaît pas (sauvegarde automatique, réglable dans le Dressing intelligent), met
 * une case à cocher sur chaque annonce et une barre d'actions en bas de la page pour agir sur la sélection.
 */
export function renderWardrobe(body: HTMLElement, ctx: ToolsContext): void {
  const wardrobe = wardrobeMemberId(location.href);
  if (!wardrobe || ctx.member.state !== "logged_in" || ctx.member.memberId !== wardrobe) return;
  const out = msg("Chargement de vos annonces…");
  // Sauvegarde manuelle : tout le dressing, tout de suite (la sauvegarde automatique passe toutes les 10 minutes).
  const again = button("Sauvegarder tout le dressing", "btn");
  again.addEventListener("click", async () => {
    again.disabled = true;
    const res = await syncWardrobe({ memberId: wardrobe, connectionId: ctx.account?.connectionId ?? null, force: true, onProgress: (n, total) => setMsg(out, `Lecture du dressing : ${n}${total ? ` sur ${total}` : ""} annonces…`) });
    if (!res) setMsg(out, "Vinted n'a pas répondu : réessayez dans un instant.", "warn");
    else if (!res.enabled) setMsg(out, "La sauvegarde est désactivée dans Selio (Stock › Dressing intelligent).", "warn");
    else setMsg(out, `${res.loaded} annonces lues, ${res.created} nouvelle(s) dans Selio${res.photosAdded ? `, photos ajoutées à ${res.photosAdded}` : ""}.`, "ok");
    again.disabled = false;
    void overlayWardrobe(ctx);
  });
  body.append(el("section", { className: "sec" }, [el("p", { className: "title", text: "Dressing intelligent" }), msg("Vos annonces sont sauvegardées seules toutes les 10 minutes. Pour agir sur des annonces : choisissez l'action dans la barre en bas, cochez-les, puis « Valider »."), out, el("div", { className: "actions" }, [again])]));
  void overlayWardrobe(ctx).then((text) => setMsg(out, text, "ok"));
}

/** Titre et prix lus sur une carte du dressing (lien, image, texte « 12,00 € ») ; null si rien d'exploitable. */
export function cardListing(anchor: HTMLAnchorElement, card: HTMLElement, ref: string): { externalRef: string; url: string; title: string; priceCents: number | null } | null {
  const img = card.querySelector("img");
  const raw = (anchor.getAttribute("title") || img?.getAttribute("alt") || anchor.textContent || "").replace(/\s+/g, " ").trim();
  // L'attribut alt de Vinted peut contenir « Titre, marque : X, taille : Y, 12,00 € » : on garde le début.
  const title = raw.split(/,\s*(?:marque|brand|taille|size|état|condition)\s*:/i)[0]!.slice(0, 200).trim();
  if (!title) return null;
  const price = /(\d{1,5})(?:[,.](\d{2}))?\s*€/.exec(card.textContent ?? "");
  const url = new URL(anchor.getAttribute("href") ?? "", location.href);
  url.hash = "";
  url.search = "";
  return { externalRef: ref, url: url.toString(), title, priceCents: price ? Number(price[1]) * 100 + Number(price[2] ?? 0) : null };
}

const CARD_ATTR = "data-selio-card";

/** Cartes d'annonce de la page : lien → conteneur de la carte (ou le lien lui-même). */
function cards(): Map<string, { anchor: HTMLAnchorElement; card: HTMLElement }> {
  const map = new Map<string, { anchor: HTMLAnchorElement; card: HTMLElement }>();
  for (const sel of WARDROBE_ITEM_LINK_SELECTORS) {
    let list: HTMLAnchorElement[] = [];
    try {
      list = Array.from(document.querySelectorAll<HTMLAnchorElement>(sel));
    } catch {
      continue;
    }
    for (const a of list) {
      const ref = /\/items\/(\d{1,20})/.exec(a.getAttribute("href") ?? "")?.[1];
      if (!ref || map.has(ref)) continue;
      const card = (a.closest('[data-testid*="grid-item"], [data-testid*="item-box"], li, article') as HTMLElement | null) ?? (a.parentElement as HTMLElement | null) ?? a;
      map.set(ref, { anchor: a, card });
      if (map.size >= 500) break;
    }
    if (map.size > 0) break;
  }
  return map;
}

const BAR_ATTR = "data-selio-bar";
const wardrobeSelected = new Set<string>();
let dockAction: "schedule" | "edit" | "republish" | "transfer" | null = null;
/** Ligne d'état du dock (« 214 annonces · sauvegardées il y a 3 min »), mise à jour par la sauvegarde automatique. */
let dockStatusText = "";
let dockStatusEl: HTMLElement | null = null;
function setDockStatus(text: string): void {
  dockStatusText = text;
  if (dockStatusEl) dockStatusEl.textContent = text;
}

/** Infos Selio pour beaucoup d'annonces (lots de 60). */
async function dressingInfoAll(refs: string[]): Promise<{ ok: true; data: unknown[] } | { ok: false; message: string }> {
  const out: unknown[] = [];
  for (let i = 0; i < refs.length; i += 60) {
    const r = await send({ type: "dressingInfo", externalRefs: refs.slice(i, i + 60) });
    if (!r.ok) return { ok: false, message: r.message };
    out.push(...listOf<unknown>(r.data));
  }
  return { ok: true, data: out };
}

/** Photos visibles d'une carte du dressing (https seulement). */
function cardPhotos(card: HTMLElement): string[] {
  return [...card.querySelectorAll("img")].map((i) => i.getAttribute("src") ?? "").filter((u) => /^https:\/\/[^\s"'<>]+$/.test(u) && u.length <= 500).slice(0, 12);
}

/** Liste renvoyée par Selio, ou liste vide si la réponse est inattendue (jamais d'erreur dans la page Vinted). */
function listOf<T>(data: unknown): T[] {
  return Array.isArray(data) ? (data as T[]) : [];
}

/**
 * Infos Selio et case à cocher sous chaque carte (hôte isolé, shadow DOM fermé), barre d'actions en bas de la page ;
 * le DOM de Vinted n'est pas modifié ailleurs. Les annonces inconnues sont d'abord enregistrées (sauvegarde auto).
 */
export async function overlayWardrobe(ctx?: ToolsContext): Promise<string> {
  const found = cards();
  if (found.size === 0) {
    reportStructure("wardrobe", ["items"]);
    return "Aucune annonce reconnue sur cette page.";
  }
  const refs = [...found.keys()];
  let r = await dressingInfoAll(refs);
  if (!r.ok) return r.message;
  let known = new Set(listOf<{ externalRef: string }>(r.data).map((e) => e.externalRef));
  // Sauvegarde automatique des annonces inconnues (le serveur respecte le réglage du Dressing intelligent).
  const unknown = refs.filter((ref) => !known.has(ref)).map((ref) => { const c = found.get(ref)!; const l = cardListing(c.anchor, c.card, ref); return l ? { ...l, photoUrls: cardPhotos(c.card) } : null; }).filter((x): x is NonNullable<typeof x> => x !== null);
  let saved = 0;
  let autoOff = false;
  if (unknown.length) {
    for (let i = 0; i < unknown.length && !autoOff; i += 60) {
      const s = await send({ type: "autoSaveListings", connectionId: ctx?.account?.connectionId ?? null, listings: unknown.slice(i, i + 60) });
      if (!s.ok) break;
      const d = (s.data ?? {}) as { enabled?: boolean; created?: number };
      saved += typeof d.created === "number" ? d.created : 0;
      autoOff = d.enabled === false;
    }
    if (saved > 0) {
      r = await dressingInfoAll(refs);
      if (r.ok) known = new Set(listOf<{ externalRef: string }>(r.data).map((e) => e.externalRef));
    }
  }
  const info = new Map(listOf<DressingInfo>(r.ok ? r.data : []).map((e) => [e.externalRef, e]));
  // Sélection gardée quand Vinted charge d'autres annonces en bas de page (le dock est alors reconstruit).
  const selected = wardrobeSelected;
  for (const ref of [...selected]) if (!found.has(ref)) selected.delete(ref);
  const dock = selectionDock(selected, found, info, ctx ?? null);
  // Sur chaque carte : seulement une petite case ronde posée sur la photo (aucune fenêtre sous l'annonce).
  for (const [ref, { card }] of found) {
    card.querySelector(`[${CARD_ATTR}]`)?.remove();
    const view = card.ownerDocument.defaultView;
    const pos = view && typeof view.getComputedStyle === "function" ? view.getComputedStyle(card).position : card.style.position;
    if (!pos || pos === "static") card.style.position = "relative";
    const host = document.createElement("div");
    host.setAttribute(CARD_ATTR, ref);
    host.style.cssText = "position:absolute;top:8px;right:8px;z-index:6;";
    // Mode sélection (bouton « Sélectionner » du dock) : cases cachées tant qu'il n'est pas activé.
    host.style.display = dock.selecting() ? "" : "none";
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `${PANEL_CSS}\n${PICK_CSS}`;
    shadow.append(style);
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "pick";
    box.title = info.has(ref) ? "Sélectionner (dans Selio)" : "Sélectionner";
    box.setAttribute("aria-label", "Sélectionner cette annonce");
    box.addEventListener("click", (ev) => ev.stopPropagation());
    box.addEventListener("change", () => { if (box.checked) selected.add(ref); else selected.delete(ref); dock.refresh(); });
    dock.boxes.set(ref, box);
    shadow.append(box);
    card.append(host);
    card.querySelector(`[${SCORE_ATTR}]`)?.remove();
    const e = info.get(ref);
    if (e && e.score !== null) card.append(scoreBadge(ref, e));
  }
  return `${found.size} annonce(s) sur la page, ${known.size} dans Selio${saved ? ` (${saved} enregistrée(s) automatiquement)` : ""}${autoOff ? " · sauvegarde automatique désactivée dans le Dressing intelligent" : ""}.`;
}

type DressingInfo = { externalRef: string; marginCents: number | null; daysInStock: number; daysOnline?: number | null; suggestedAction: string | null; score: number | null };

const SCORE_ATTR = "data-selio-score";
const SCORE_CSS = `.score{display:flex;align-items:center;gap:4px;height:24px;padding:0 8px;border-radius:8px;background:var(--surface);color:var(--text);border:1px solid var(--border);box-shadow:0 1px 4px rgba(0,0,0,.25);font:600 12px/1 var(--font-sans,system-ui);font-variant-numeric:tabular-nums;cursor:help}
.score i{width:8px;height:8px;border-radius:3px;display:block}
.score.good i{background:var(--success,#16a34a)}.score.mid i{background:var(--warning,#d97706)}.score.low i{background:var(--danger,#dc2626)}`;

/**
 * Score Selio posé en haut à droite de la photo (retour d'Ibrahim : « les petits scores pour les vêtements »).
 * Visible seulement dans ce navigateur, par le vendeur : rien n'est ajouté à l'annonce sur Vinted.
 */
function scoreBadge(ref: string, e: DressingInfo): HTMLElement {
  const host = document.createElement("div");
  host.setAttribute(SCORE_ATTR, ref);
  host.style.cssText = `position:absolute;top:8px;left:8px;z-index:5;${document.documentElement.hasAttribute("data-selio-noscores") ? "display:none;" : ""}`;
  const shadow = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `${PANEL_CSS}\n${SCORE_CSS}`;
  const score = e.score ?? 0;
  const band = score >= 70 ? "good" : score >= 40 ? "mid" : "low";
  const badge = el("span", { className: `score ${band}` }, [el("i"), String(score)]);
  const days = typeof e.daysOnline === "number" ? `en ligne depuis ${e.daysOnline} j` : `${e.daysInStock} j en stock`;
  const tip = `Score Selio ${score}/100 : chances de vendre vite (prix, ancienneté, photos), ${days}.${e.suggestedAction ? ` Conseil : ${e.suggestedAction}.` : ""} Visible par vous seul.`;
  badge.title = tip;
  badge.setAttribute("aria-label", tip);
  shadow.append(style, badge);
  host.addEventListener("click", (ev) => { ev.stopPropagation(); ev.preventDefault(); });
  return host;
}

// Case de sélection : petit carré blanc en haut à droite de la photo, vert Selio une fois cochée (comme Bleam).
const PICK_CSS = `.pick{appearance:none;-webkit-appearance:none;width:20px;height:20px;margin:0;border-radius:4px;border:1px solid #d4d4d8;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.15);cursor:pointer;display:grid;place-content:center}
.pick:checked{background:var(--accent);border-color:var(--accent)}
.pick:checked::after{content:"";width:9px;height:5px;border-left:2px solid #fff;border-bottom:2px solid #fff;transform:translateY(-1px) rotate(-45deg)}
.pick:focus-visible{outline:none;box-shadow:0 0 0 3px var(--p-ring)}`;

// Barre du dressing : le dock de Selio, au centre, en carrés (choix d'Ibrahim et Elias du 23/12/2026 : l'ergonomie d'un outil
// complet, avec notre propre dessin). Fenêtres centrées sur fond assombri, titre et pied fixes.
const DOCK_CSS = `
.bar{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);display:flex;align-items:center;gap:8px;padding:8px 10px 8px 14px;background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:18px;box-shadow:var(--shadow-lg),0 2px 6px rgba(17,17,26,.08);max-width:calc(100vw - 24px);overflow-x:auto}
.brand{display:flex;flex-direction:column;line-height:1.2;min-width:104px;max-width:150px}
.brand b{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600}
.brand .mark img{height:14px}
.st{font-size:10.5px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.st:empty{display:none}
.grp{display:flex;gap:6px}
.sep{width:1px;align-self:stretch;margin:4px 2px;background:var(--border);flex:none}
.sq{appearance:none;flex:none;width:62px;height:54px;padding:0 2px;border-radius:14px;border:1px solid var(--border);background:var(--surface-muted);color:var(--text);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;cursor:pointer;font-size:10px;font-weight:600;font-family:inherit;white-space:nowrap;transition:background .15s,color .15s,transform .15s,border-color .15s}
.sq svg{width:20px;height:20px}
.sq:hover:not(:disabled){background:var(--accent-soft);color:var(--accent);border-color:var(--accent);transform:translateY(-2px)}
.sq.main,.sq.on{background:var(--accent);color:var(--on-accent);border-color:var(--accent)}
.sq.main:hover:not(:disabled){background:var(--accent-hover);color:var(--on-accent)}
.sq:disabled{opacity:.4;cursor:not-allowed}
.sq:focus-visible{outline:none;box-shadow:var(--focus-ring)}
.bb{appearance:none;display:inline-flex;align-items:center;gap:7px;height:38px;padding:0 14px;border-radius:10px;border:0;background:var(--accent);color:var(--on-accent);font:600 14px/1 inherit;font-family:inherit;cursor:pointer;white-space:nowrap}
.bb svg{width:16px;height:16px}
.bb:hover{background:var(--accent-hover)}
.bb:disabled{opacity:.55;cursor:not-allowed}
.bb:focus-visible{outline:none;box-shadow:0 0 0 3px var(--p-ring)}
.scrim{position:fixed;inset:0;background:rgba(0,0,0,.45);backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);display:grid;place-items:center;padding:16px}
.modal{width:min(702px,100%);max-height:min(665px,calc(100vh - 32px));display:flex;flex-direction:column;background:var(--p-bg);color:var(--p-fg);border-radius:18px;box-shadow:var(--shadow-lg);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;overflow:hidden}
.modal.sm{width:min(420px,100%)}
.mh{padding:20px 22px;border-bottom:1px solid var(--p-border);font-size:18px;font-weight:600}
.mb{padding:8px 22px 18px;overflow:auto;flex:1}
.mf{display:flex;justify-content:flex-end;gap:10px;padding:14px 22px;border-top:1px solid var(--p-border)}
.mf .bb{height:40px;padding:0 20px}
.cancel{appearance:none;height:40px;padding:0 18px;border-radius:6px;border:1px solid var(--p-border);background:var(--p-bg);color:var(--p-fg);font:500 14px/1 inherit;font-family:inherit;cursor:pointer}
.cancel:hover{background:var(--p-hover)}
.mb h5{display:flex;align-items:center;gap:8px;margin:18px 0 6px;padding-bottom:10px;border-bottom:2px solid var(--accent);font-size:16px;font-weight:600}
.mb h5 svg{width:18px;height:18px}
.opt{display:flex;align-items:center;gap:10px;padding:10px 0}
.opt>svg{width:18px;height:18px;color:var(--accent);flex:none}
.opt .t{flex:1;font-weight:600}
.opt .d{display:block;font-weight:400;font-size:12.5px;color:var(--p-muted-fg)}
.sub{margin:0 0 6px 28px;display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:13px;color:var(--p-muted-fg)}
.sub input{width:72px;height:32px}
.sub.flat{margin-left:0}
input.sw{appearance:none;-webkit-appearance:none;position:relative;width:44px;height:24px;padding:0;border-radius:999px;background:#e4e4e7;border:0;cursor:pointer;flex:none;margin:0;transition:background .15s}
input.sw::after{content:"";position:absolute;top:2px;left:2px;width:20px;height:20px;border-radius:999px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2);transition:transform .15s}
input.sw:checked{background:var(--accent)}input.sw:checked::after{transform:translateX(20px)}
.seg{display:inline-flex;border:1px solid var(--p-border);border-radius:6px;overflow:hidden}
.seg button{appearance:none;border:0;background:var(--p-bg);color:var(--p-fg);height:32px;padding:0 12px;font:500 13px inherit;font-family:inherit;cursor:pointer}
.seg button+button{border-left:1px solid var(--p-border)}
.seg button.on{background:var(--accent);color:var(--on-accent)}
.box{margin:8px 0;padding:10px 12px;border-radius:8px;background:var(--p-muted);border:1px solid var(--p-border);font-size:13px;color:var(--p-muted-fg)}
.box b{color:var(--p-fg)}
.r{display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-bottom:1px solid var(--p-border);font-size:13px}
.r span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:65%}
.r span:last-child{color:var(--p-muted-fg);text-align:right}
.modal input[type=datetime-local],.modal input[type=number]{height:34px;border:1px solid var(--p-border);border-radius:6px;padding:0 8px;font:14px inherit;font-family:inherit;background:var(--p-bg);color:var(--p-fg)}
.center{text-align:center;padding:18px 22px 6px}.center h4{margin:0 0 6px;font-size:16px}.center p{margin:0;color:var(--p-muted-fg);font-size:13px}
.mf.full .bb{flex:1;justify-content:center}
@media (max-width:720px){.bar{gap:6px;padding:6px 8px}.brand{display:none}.sq{width:54px;height:46px}.sq svg{width:18px;height:18px}}`;

type DockAction = "schedule" | "edit" | "republish" | "transfer";
const DOCK_LABEL: Record<DockAction, string> = { schedule: "Planifier", edit: "Modifier", republish: "Republier", transfer: "Transposer" };

/**
 * Dock du dressing : à gauche ce qui concerne tout le dressing (Sauver, Prévues, Stock auto, Scores), à droite les actions sur
 * des annonces (Planifier, Modifier, Republier, Transposer). Un clic sur une action passe en sélection (cases sur les photos,
 * « Annuler », « Tout », « Valider »), puis une fenêtre centrée règle l'action. Seules les options que Selio exécute vraiment
 * sont proposées.
 */
function selectionDock(selected: Set<string>, found: Map<string, { anchor: HTMLAnchorElement; card: HTMLElement }>, info: Map<string, DressingInfo>, ctx: ToolsContext | null): { refresh: () => void; boxes: Map<string, HTMLInputElement>; selecting: () => boolean } {
  document.querySelector(`[${BAR_ATTR}]`)?.remove();
  const all = [...found.keys()];
  const host = document.createElement("div");
  host.setAttribute(BAR_ATTR, "1");
  host.style.cssText = "position:fixed;inset:auto 0 0 0;z-index:2147482000;";
  const shadow = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `${PANEL_CSS}\n${DOCK_CSS}`;
  shadow.append(style);
  const boxes = new Map<string, HTMLInputElement>();
  let action: DockAction | null = dockAction;

  const bb = (name: Parameters<typeof icon>[0] | null, label: string, cls = "bb") => {
    const b = el("button", { className: cls }) as HTMLButtonElement;
    b.type = "button";
    if (name) b.append(icon(name));
    b.append(el("span", { text: label }));
    b.setAttribute("aria-label", label);
    return b;
  };
  const openApp = (path: (typeof APP_PATHS)[number]) => void send({ type: "openApp", path });

  // ---- fenêtres
  const scrim = el("div", { className: "scrim" });
  scrim.hidden = true;
  const closeModal = () => { scrim.hidden = true; scrim.replaceChildren(); };
  scrim.addEventListener("click", (e) => { if (e.target === scrim) closeModal(); });
  const modal = (title: string, body: Node[], confirmLabel: string, onConfirm: (out: HTMLElement, ok: HTMLButtonElement) => void, small = false) => {
    const out = msg("");
    const ok = bb("check", confirmLabel);
    const cancel = el("button", { className: "cancel", text: "Annuler" }) as HTMLButtonElement;
    cancel.type = "button";
    cancel.addEventListener("click", closeModal);
    ok.addEventListener("click", () => onConfirm(out, ok));
    const m = el("div", { className: small ? "modal sm" : "modal" }, [el("div", { className: "mh", text: title }), el("div", { className: "mb" }, [...body, out]), el("div", { className: "mf" }, [cancel, ok])]);
    m.setAttribute("role", "dialog");
    m.setAttribute("aria-modal", "true");
    m.setAttribute("aria-label", title);
    scrim.replaceChildren(m);
    scrim.hidden = false;
    ok.focus();
  };
  const section = (name: Parameters<typeof icon>[0], title: string) => el("h5", {}, [icon(name), title]);
  const toggle = (name: Parameters<typeof icon>[0], title: string, desc: string, sub?: HTMLElement) => {
    const sw = el("input", { className: "sw" }) as HTMLInputElement;
    sw.type = "checkbox";
    sw.setAttribute("aria-label", title);
    const row = el("label", { className: "opt" }, [icon(name), el("span", { className: "t" }, [title, el("span", { className: "d", text: desc })]), sw]);
    if (sub) { sub.hidden = true; sw.addEventListener("change", () => { sub.hidden = !sw.checked; }); }
    return { row, sw, nodes: sub ? [row, sub] : [row] };
  };
  const numberInput = (value: number, min: number, max: number, label: string) => {
    const i = el("input") as HTMLInputElement;
    i.type = "number"; i.min = String(min); i.max = String(max); i.value = String(value);
    i.setAttribute("aria-label", label);
    return i;
  };
  const pct = (i: HTMLInputElement) => Math.min(50, Math.max(1, Math.round(Number(i.value) || 10)));
  const titleOf = (ref: string) => cardListing(found.get(ref)!.anchor, found.get(ref)!.card, ref)?.title ?? `Annonce ${ref}`;
  const list = () => [...selected];

  const queue = async (steps: { action: ListingAction; percent: number; runAt: string | null }[], out: HTMLElement, ok: HTMLButtonElement, done: string) => {
    ok.disabled = true;
    const refs = list();
    setMsg(out, `Envoi de ${refs.length} annonce(s) à Selio…`);
    let n = 0, waiting = 0, last = "";
    for (const ref of refs) {
      let good = true;
      for (const st of steps) {
        const r = await send({ type: "listingAction", externalRef: ref, action: st.action, percent: st.percent, runAt: st.runAt });
        if (!r.ok) { good = false; last = r.message; break; }
        if ((r.data as { state?: string }).state === "waiting_activation") waiting++;
      }
      if (good) n++;
    }
    setMsg(out, `${done} : ${n}/${refs.length} annonce(s) confiée(s) à Selio${waiting ? `, ${waiting} en attente d'activation` : ""}. Suivi dans Selio › Journal.${last ? ` ${last}` : ""}`, last ? "warn" : "ok");
    if (!last) setTimeout(() => { closeModal(); setAction(null); }, 1800);
    else ok.disabled = false;
  };

  const openFor = (a: DockAction) => {
    const n = selected.size;
    if (a === "republish") {
      const price = el("div", { className: "sub" });
      const p = numberInput(5, 1, 50, "Baisse en pourcentage");
      price.append("Baisser le prix de", p, "% après la republication");
      const priceT = toggle("euro", "Modification du prix", "Baisse appliquée juste après la remise en ligne", price);
      const when = el("div", { className: "sub" });
      const at = el("input") as HTMLInputElement;
      at.type = "datetime-local";
      at.setAttribute("aria-label", "Date de la republication");
      when.append("Republier le", at);
      const whenT = toggle("calendar", "Planifier", "Choisir le jour et l'heure au lieu de maintenant", when);
      modal(`Republier (${n})`, [
        section("republish", "1. Modifications de l'annonce"),
        ...priceT.nodes,
        el("div", { className: "box" }, [el("b", { text: "Photos et texte : " }), "repris tels quels depuis votre annonce. Le prix de départ est vérifié par Selio d'après les ventes comparables."]),
        section("sliders", "2. Paramètres de republication"),
        ...whenT.nodes,
        el("div", { className: "box" }, [el("b", { text: "Délai entre republications : " }), "une annonce à la fois, avec une pause de 2 à 4 minutes, dans la fenêtre réservée à Selio. ", el("b", { text: `Durée estimée : environ ${Math.max(2, n * 3)} min.` }), " Conseil : moins de 30 republications par jour et par compte."]),
      ], `Confirmer`, (out, ok) => {
        let runAt: string | null = null;
        if (whenT.sw.checked) { const t = Date.parse(at.value); if (Number.isNaN(t)) return setMsg(out, "Choisissez la date de republication.", "err"); runAt = new Date(t).toISOString(); }
        const steps: { action: ListingAction; percent: number; runAt: string | null }[] = [{ action: "republish", percent: 10, runAt }];
        if (priceT.sw.checked) steps.push({ action: "price_down", percent: pct(p), runAt });
        void queue(steps, out, ok, "Republication");
      });
    } else if (a === "edit") {
      let kind: "price_down" | "price_up" = "price_down";
      const seg = el("div", { className: "seg" });
      const help = el("p", { className: "d", text: "Réduisez le prix de tous les articles sélectionnés." });
      const amount = numberInput(5, 1, 50, "Pourcentage");
      const unit = el("span", { text: "%" });
      const label = el("span", { text: "Réduction de" });
      for (const [k, t] of [["price_down", "Réduction"], ["price_up", "Augmentation"]] as const) {
        const b = el("button", { text: t, className: k === kind ? "on" : "" }) as HTMLButtonElement;
        b.type = "button";
        b.addEventListener("click", () => { kind = k; for (const c of seg.children) c.classList.toggle("on", c === b); help.textContent = k === "price_down" ? "Réduisez le prix de tous les articles sélectionnés." : "Augmentez le prix de tous les articles sélectionnés."; label.textContent = k === "price_down" ? "Réduction de" : "Augmentation de"; });
        seg.append(b);
      }
      const when = el("div", { className: "sub" });
      const at = el("input") as HTMLInputElement;
      at.type = "datetime-local";
      at.setAttribute("aria-label", "Date de la modification");
      when.append("Modifier le", at);
      const whenT = toggle("calendar", "Planifier", "Choisir le jour et l'heure au lieu de maintenant", when);
      modal(`Modifier ${n} article${n > 1 ? "s" : ""}`, [
        section("euro", "Modification du prix"),
        el("div", { className: "sub flat" }, [el("span", { text: "Type de modification :" }), seg]),
        help,
        el("div", { className: "sub flat" }, [label, amount, unit]),
        el("div", { className: "box" }, [el("b", { text: "Réduction : " }), "diminue le prix actuel de chaque article. ", el("b", { text: "Augmentation : " }), "augmente le prix actuel de chaque article. Selio ne descend jamais sous votre prix plancher."]),
        section("clock", "Délai entre les modifications"),
        ...whenT.nodes,
        el("div", { className: "box", text: "Une modification à la fois, avec une pause entre chaque article." }),
      ], "Confirmer", (out, ok) => {
        let runAt: string | null = null;
        if (whenT.sw.checked) { const t = Date.parse(at.value); if (Number.isNaN(t)) return setMsg(out, "Choisissez la date.", "err"); runAt = new Date(t).toISOString(); }
        void queue([{ action: kind, percent: pct(amount), runAt }], out, ok, "Modification du prix");
      });
    } else if (a === "schedule") {
      const at = el("input") as HTMLInputElement;
      at.type = "datetime-local";
      at.setAttribute("aria-label", "Date de la republication");
      modal(`Planifier (${n})`, [
        section("calendar", "Date de la republication"),
        el("div", { className: "sub flat" }, ["Republier le", at]),
        el("div", { className: "rows" }, list().map((ref) => el("div", { className: "r" }, [el("span", { text: titleOf(ref) }), el("span", { text: "republication planifiée" })]))),
        el("div", { className: "box", text: "Le jour venu, Selio republie une annonce à la fois dans la fenêtre réservée à Selio : Chrome doit être ouvert." }),
      ], "Confirmer", (out, ok) => {
        const t = Date.parse(at.value);
        if (Number.isNaN(t)) return setMsg(out, "Choisissez une date.", "err");
        void queue([{ action: "republish", percent: 10, runAt: new Date(t).toISOString() }], out, ok, "Planification");
      });
    } else {
      let target: PickableAccount | null = null;
      const picker = accountPicker(ctx, (acc) => { target = acc; });
      modal(`Transposer (${n})`, [section("transfer", "Vers quel compte Vinted ?"), picker, el("div", { className: "box", text: "Ensuite, connectez-vous à ce compte sur Vinted et ouvrez « Vendre » : Selio remplit le formulaire avec les photos, le titre et le prix." })], "Confirmer", async (out, ok) => {
        if (!target) return setMsg(out, "Choisissez le compte de destination.", "err");
        ok.disabled = true;
        let good = 0, last = "";
        for (const ref of list()) {
          const { anchor, card } = found.get(ref)!;
          const l = cardListing(anchor, card, ref);
          if (!l) continue;
          const photos = [...card.querySelectorAll("img")].map((i) => i.getAttribute("src") ?? "").filter((u) => u.startsWith("https://")).slice(0, 20);
          const r = await send({ type: "transferCreate", transfer: { sourceConnectionId: ctx?.account?.connectionId ?? null, sourceMemberId: ctx && ctx.member.state === "logged_in" ? ctx.member.memberId : null, targetConnectionId: target.connectionId, externalRef: ref, url: l.url, title: l.title, description: "", priceCents: l.priceCents, brand: null, size: null, condition: null, photoUrls: photos } });
          if (r.ok) good++; else last = r.message;
        }
        setMsg(out, `${good} article(s) prêt(s) pour ${accountName(target)}.${last ? ` ${last}` : ""}`, last ? "warn" : "ok");
        ok.disabled = false;
      });
    }
  };

  // ---- dock
  const sq = (name: Parameters<typeof icon>[0], short: string, full: string, cls = "sq") => {
    const b = el("button", { className: cls, title: full }) as HTMLButtonElement;
    b.type = "button";
    b.append(icon(name), el("span", { text: short }));
    b.setAttribute("aria-label", full);
    return b;
  };
  const saves = sq("download", "Sauver", "Enregistrer toutes les annonces de la page dans Selio");
  saves.addEventListener("click", () => {
    const listings = all.map((ref) => cardListing(found.get(ref)!.anchor, found.get(ref)!.card, ref)).filter((x): x is NonNullable<typeof x> => x !== null).map((l) => ({ ...l, photoUrls: cardPhotos(found.get(l.externalRef)?.card ?? document.body) }));
    setDockStatus("Sauvegarde en cours…");
    void send({ type: "autoSaveListings", connectionId: ctx?.account?.connectionId ?? null, listings: listings.slice(0, 60) }).then((r) => {
      if (!r.ok) return setDockStatus(r.message);
      const d = (r.data ?? {}) as { enabled?: boolean; created?: number };
      setDockStatus(d.enabled === false ? "Sauvegarde désactivée dans Selio (Dressing)" : `${listings.length} annonces sauvegardées${d.created ? `, dont ${d.created} nouvelles` : ""}`);
    });
  });
  const plans = sq("calendar", "Prévues", "Voir les actions prévues dans Selio");
  plans.addEventListener("click", () => openApp("/app/journal"));
  const stock = sq("republish", "Stock auto", "Réglages du stock automatique dans Selio");
  stock.addEventListener("click", () => openApp("/app/gestion-stock"));
  const scores = sq("sliders", "Scores", "Afficher ou masquer les scores Selio sur les photos");
  const scoresShown = () => !document.documentElement.hasAttribute("data-selio-noscores");
  const markScores = () => { scores.classList.toggle("on", scoresShown()); scores.setAttribute("aria-pressed", String(scoresShown())); };
  markScores();
  scores.addEventListener("click", () => {
    const hide = scoresShown();
    document.documentElement.toggleAttribute("data-selio-noscores", hide);
    for (const h of document.querySelectorAll<HTMLElement>(`[${SCORE_ATTR}]`)) h.style.display = hide ? "none" : "";
    markScores();
  });
  const status = el("span", { className: "st", text: dockStatusText });
  dockStatusEl = status;
  const head = el("b", {}, [brandMark("auto"), "Selio"]);
  const picked = el("span", { className: "st" });
  const general = el("div", { className: "grp" }, [saves, plans, stock, scores]);
  const sep = el("span", { className: "sep" });
  const actions = el("div", { className: "grp" });

  const setAction = (a: DockAction | null) => {
    action = a;
    dockAction = a;
    if (!a) { selected.clear(); for (const box of boxes.values()) box.checked = false; }
    for (const h of document.querySelectorAll<HTMLElement>(`[${CARD_ATTR}]`)) h.style.display = a ? "" : "none";
    render();
  };
  const render = () => {
    actions.replaceChildren();
    const choosing = action !== null;
    general.hidden = choosing;
    sep.hidden = choosing;
    status.hidden = choosing;
    picked.hidden = !choosing;
    if (!action) {
      for (const [a, ic, full] of [["schedule", "clock", "Planifier une republication"], ["edit", "edit", "Modifier le prix"], ["republish", "republish", "Republier"], ["transfer", "transfer", "Transposer vers un autre compte"]] as const) {
        const b = sq(ic, DOCK_LABEL[a], full);
        b.addEventListener("click", () => setAction(a));
        actions.append(b);
      }
      return;
    }
    const n = selected.size;
    picked.textContent = `${DOCK_LABEL[action]} : ${n} choisie${n > 1 ? "s" : ""}`;
    const cancel = sq("close", "Annuler", "Annuler la sélection");
    cancel.addEventListener("click", () => setAction(null));
    const every = n < all.length;
    const pickAll = sq("checks", every ? "Tout" : "Aucune", every ? "Tout sélectionner" : "Tout désélectionner");
    pickAll.addEventListener("click", () => {
      for (const ref of all) { if (every) selected.add(ref); else selected.delete(ref); const box = boxes.get(ref); if (box) box.checked = every; }
      render();
    });
    const confirm = sq("check", `Valider (${n})`, `${DOCK_LABEL[action]} les annonces cochées`, "sq main");
    confirm.disabled = n === 0;
    confirm.addEventListener("click", () => { if (action) openFor(action); });
    actions.append(cancel, pickAll, confirm);
  };
  const bar = el("div", { className: "bar" }, [el("div", { className: "brand" }, [head, status, picked]), general, sep, actions]);
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Selio : actions sur le dressing");
  shadow.append(bar, scrim);
  document.body.append(host);
  setAction(action);
  return { refresh: render, boxes, selecting: () => action !== null };
}

// ---------------------------------------------------------------- dressing intelligent automatique

/** Compte Vinted connecté sur la page ET relié à Selio, sans rien afficher ; null sinon. */
async function silentContext(): Promise<(ToolsContext & { account: VintedAccount }) | null> {
  const member = await currentMember();
  if (member.state !== "logged_in" || !member.memberId) return null;
  const r = await send({ type: "linkState" });
  if (!r.ok) return null;
  const d = r.data as { paired?: boolean; accounts?: unknown } | null;
  if (!d?.paired) return null;
  const account = matchAccount(listOf<VintedAccount>(d.accounts), member);
  return account && account.status !== "disconnected" ? { member, account } : null;
}

const ago = (ms: number) => (ms < 90_000 ? "à l'instant" : `il y a ${Math.round(ms / 60_000)} min`);
let autoUrl = "";
let watcher: MutationObserver | null = null;
let syncTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Sans clic (retour d'Ibrahim) : sur son propre dressing, les outils apparaissent seuls (cases, dock, infos) et
 * suivent les annonces que Vinted charge en faisant défiler ; sur toute page Vinted, le dressing complet est
 * sauvegardé dans Selio au plus toutes les 10 minutes. Rien ne se passe si le compte n'est pas relié à Selio.
 */
export async function autoTools(): Promise<void> {
  const url = location.href;
  if (autoUrl === url) return;
  autoUrl = url;
  const ctx = await silentContext();
  if (!ctx || location.href !== url) return;
  const memberId = ctx.member.state === "logged_in" ? ctx.member.memberId : null;
  if (!memberId) return;
  const runSync = async (force = false) => {
    const res = await syncWardrobe({ memberId, connectionId: ctx.account.connectionId, force, onProgress: (n, total) => setDockStatus(`Lecture du dressing : ${n}${total ? `/${total}` : ""}`) });
    if (!res) return;
    setDockStatus(res.enabled ? `${res.loaded} annonces · sauvegardées ${ago(0)}` : "Sauvegarde auto désactivée dans Selio");
    const stamp = Date.now();
    if (res.enabled) setTimeout(() => setDockStatus(`${res.loaded} annonces · sauvegardées ${ago(Date.now() - stamp)}`), 5 * 60_000);
  };
  void runSync();
  if (!syncTimer) syncTimer = setInterval(() => void runSync(), SYNC_EVERY_MS);
  if (wardrobeMemberId(url) !== memberId) { watcher?.disconnect(); watcher = null; document.querySelector(`[${BAR_ATTR}]`)?.remove(); return; }
  await overlayWardrobe(ctx);
  // Vinted charge les annonces suivantes en bas de page : on les ajoute sans rien demander.
  watcher?.disconnect();
  if (typeof MutationObserver === "undefined") return;
  let seen = cards().size;
  let pending: ReturnType<typeof setTimeout> | null = null;
  watcher = new MutationObserver(() => {
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      if (location.href !== url) { watcher?.disconnect(); return; }
      const now = cards().size;
      if (now !== seen) { seen = now; void overlayWardrobe(ctx); }
    }, 1500);
  });
  watcher.observe(document.body, { childList: true, subtree: true });
}
