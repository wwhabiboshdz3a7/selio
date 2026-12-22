import { fire } from "./events";
import markInk from "./assets/mark-ink-48.png?inline";
import markWhite from "./assets/mark-white-48.png?inline";
import { runtimeErrorMessage } from "../shared/runtime";
import type { BackgroundResponse, ToBackground } from "../shared/messages";

/** Aides du panneau : texte seulement (`textContent`), jamais d'innerHTML avec des données de page ou du serveur. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: { className?: string; text?: string; title?: string } = {}, children: (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className) node.className = props.className;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.title) node.title = props.title;
  for (const c of children) node.append(typeof c === "string" ? document.createTextNode(c) : c);
  return node;
}

export function send(msg: ToBackground): Promise<BackgroundResponse> {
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

/** Icônes du panneau : tracés fixes (lucide), aucune donnée de page. */
const ICONS: Record<string, string[]> = {
  republish: ["M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8", "M21 3v5h-5", "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16", "M8 16H3v5"],
  price_up: ["M22 7 13.5 15.5 8.5 10.5 2 17", "M16 7h6v6"],
  price_down: ["M22 17 13.5 8.5 8.5 13.5 2 7", "M16 17h6v-6"],
  save: ["M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z", "M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7", "M7 3v4a1 1 0 0 0 1 1h7"],
  transfer: ["M8 3 4 7l4 4", "M4 7h16", "m16 21 4-4-4-4", "M20 17H4"],
  download: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "M7 10l5 5 5-5", "M12 15V3"],
  calendar: ["M8 2v4", "M16 2v4", "M3 10h18", "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"],
  clock: ["M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z", "M12 6v6l4 2"],
  sliders: ["M21 4h-7", "M10 4H3", "M21 12h-9", "M8 12H3", "M21 20h-5", "M12 20H3", "M14 2v4", "M8 10v4", "M16 18v4"],
  checks: ["M9 11l3 3L22 4", "M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"],
  euro: ["M4 10h12", "M4 14h9", "M19 6a7.7 7.7 0 0 0-5.2-2A7.9 7.9 0 0 0 6 12c0 4.4 3.5 8 7.8 8 2 0 3.8-.8 5.2-2"],
  printer: ["M6 9V2h12v7", "M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2", "M6 14h12v8H6z"],
  info: ["M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z", "M12 16v-4", "M12 8h.01"],
  close: ["M18 6 6 18", "m6 6 12 12"],
  check: ["M20 6 9 17l-5-5"],
  edit: ["M12 20h9", "M16.38 3.62a1 1 0 0 1 3 3L7.37 18.64a2 2 0 0 1-.86.5l-2.87.84a.5.5 0 0 1-.62-.62l.84-2.87a2 2 0 0 1 .5-.86z"],
  schedule: ["M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5", "M16 2v4", "M8 2v4", "M3 10h5", "M17.5 17.5 16 16.3V14", "M22 16a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z"],
};

/** Symbole du logo Selio (mêmes fichiers que le site), en image intégrée : aucune ressource exposée aux pages. */
export function brandMark(tone: "light" | "auto"): HTMLElement {
  const wrap = el("span", { className: `mark ${tone}` });
  const white = document.createElement("img");
  white.src = markWhite;
  white.alt = "";
  white.className = "mark-white";
  wrap.append(white);
  if (tone === "auto") {
    const ink = document.createElement("img");
    ink.src = markInk;
    ink.alt = "";
    ink.className = "mark-ink";
    wrap.append(ink);
  }
  wrap.setAttribute("aria-hidden", "true");
  return wrap;
}

export function icon(name: keyof typeof ICONS): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: "14", height: "14", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
  for (const d of ICONS[name] ?? []) {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

/** Valeur d'un champ contrôlé par la page (setter natif, puis événements « input » et « change » comme une saisie). */
export function fillField(field: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set;
  if (setter) setter.call(field, value);
  else field.value = value;
  fire(field, "input");
  fire(field, "change");
}

export const eur = (c: number | null | undefined) => (c === null || c === undefined ? "—" : (c / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" }));
