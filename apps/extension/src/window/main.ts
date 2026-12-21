import "./window.css";
import { AUTO_PROGRESS_KEY, progressView, type AutoProgress } from "../shared/progress";

/** Page d'accueil de la fenêtre réservée à Selio : action en cours, barre de progression, temps restant estimé. */
const $ = (id: string) => document.getElementById(id)!;

function show(p: AutoProgress | null) {
  const v = progressView(p, Date.now());
  $("label").textContent = v.label;
  ($("fill") as HTMLElement).style.width = `${v.percent}%`;
  $("bar").setAttribute("aria-valuenow", String(v.percent));
  $("eta").textContent = v.eta;
}

async function refresh() {
  const r = await chrome.storage.local.get(AUTO_PROGRESS_KEY);
  show((r[AUTO_PROGRESS_KEY] as AutoProgress | undefined) ?? null);
}
void refresh();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && AUTO_PROGRESS_KEY in changes) show((changes[AUTO_PROGRESS_KEY]!.newValue as AutoProgress | undefined) ?? null);
});
setInterval(() => void refresh(), 5000);
