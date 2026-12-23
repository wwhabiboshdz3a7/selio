import type { ExtensionAutomationStatus } from "@selio/contracts";
import { el, icon, send } from "./dom-helpers";

export const AUTOMATION_LABELS: Record<ExtensionAutomationStatus["key"], string> = { favorites: "Messages aux favoris", replies: "Réponses automatiques", negotiation: "Négociation automatique" };
const SETTINGS = { favorites: "/app/automatisation/favoris", replies: "/app/automatisation/reponse", negotiation: "/app/automatisation/negociation" } as const;

const listOf = (data: unknown): ExtensionAutomationStatus[] => (Array.isArray(data) ? (data as ExtensionAutomationStatus[]).filter((a) => a && a.key in AUTOMATION_LABELS) : []);

/** État des automatisations qui parlent aux acheteurs ; liste vide si Selio ne répond pas. */
export async function readAutomations(): Promise<ExtensionAutomationStatus[]> {
  const r = await send({ type: "automations" });
  return r.ok ? listOf(r.data) : [];
}

/** Partie « Automatisations » de la bulle : un voyant par fonction, la raison quand c'est rouge, et « Synchroniser ». */
export async function renderAutomations(body: HTMLElement): Promise<void> {
  const box = el("section", { className: "sec auto" });
  const sync = el("button", { className: "btn sync" });
  sync.type = "button";
  sync.setAttribute("aria-label", "Synchroniser les automatisations");
  sync.append(icon("republish"), el("span", { text: "Synchroniser" }));
  const rows = el("div", { className: "lights" });
  const note = el("p", { className: "msg" });
  note.setAttribute("role", "status");
  box.append(el("div", { className: "autohead" }, [el("p", { className: "title", text: "Automatisations" }), sync]), rows, note);
  body.append(box);
  const show = (list: ExtensionAutomationStatus[]) => {
    rows.replaceChildren(...list.map((a) => {
      const line = el("div", { className: "light" }, [el("span", { className: `led ${a.on ? "good" : "bad"}` }), el("span", { className: "lt" }, [AUTOMATION_LABELS[a.key], el("span", { className: "ld", text: a.on ? "Actif" : a.reason ?? "À synchroniser" })])]);
      if (!a.on && a.fix && a.fix !== "sync") {
        const go = el("button", { className: "btn", text: "Activer" });
        go.type = "button";
        go.addEventListener("click", () => void send(a.fix === "browser" ? { type: "openOptions" } : { type: "openApp", path: SETTINGS[a.key] }));
        line.append(go);
      }
      return line;
    }));
    if (list.length === 0) note.textContent = "Selio ne répond pas pour l'instant : réessayez dans une minute.";
  };
  sync.addEventListener("click", async () => {
    sync.disabled = true;
    sync.classList.add("turn");
    note.textContent = "Synchronisation avec Vinted…";
    const r = await send({ type: "autoSync" });
    sync.disabled = false;
    sync.classList.remove("turn");
    const list = r.ok ? listOf(r.data) : [];
    if (r.ok) show(list);
    note.textContent = !r.ok ? r.message : list.length > 0 && list.every((a) => a.on) ? "Tout est au vert." : "Encore du rouge : la raison est écrite à côté.";
  });
  show(await readAutomations());
}
