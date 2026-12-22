import "./labels.css";
import { PDFDocument } from "pdf-lib";
import { LABELS_KEY } from "../shared/messages";

/**
 * Page « Bordereaux à imprimer » (comme Bleam) : les bordereaux choisis sur Vinted sont réunis en un seul PDF,
 * imprimé d'un coup. Les fichiers sont lus directement chez Vinted ou son stockage, rien ne passe par Selio.
 */
const $ = (id: string) => document.getElementById(id)!;
const go = $("go") as HTMLButtonElement;

function linkList(urls: string[]) {
  const list = $("list");
  list.replaceChildren(...urls.map((u, i) => {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = u; a.target = "_blank"; a.rel = "noopener"; a.textContent = `Bordereau ${i + 1} (ouvrir seul)`;
    li.append(a);
    return li;
  }));
}

async function merge(urls: string[]): Promise<{ bytes: Uint8Array; failed: number }> {
  const out = await PDFDocument.create();
  let failed = 0;
  for (const u of urls) {
    try {
      const r = await fetch(u, { credentials: "include" });
      const buf = new Uint8Array(await r.arrayBuffer());
      if (!r.ok || String.fromCharCode(...buf.slice(0, 4)) !== "%PDF") { failed++; continue; }
      const src = await PDFDocument.load(buf, { ignoreEncryption: true });
      for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
    } catch {
      failed++;
    }
  }
  return { bytes: await out.save(), failed };
}

async function start() {
  const r = await chrome.storage.session.get(LABELS_KEY);
  const urls = ((r[LABELS_KEY] as string[] | undefined) ?? []).filter((u) => /^https:\/\//.test(u));
  if (urls.length === 0) { $("lead").textContent = "Aucun bordereau à imprimer : relancez depuis la page des commandes Vinted."; return; }
  $("lead").textContent = `${urls.length} bordereau${urls.length > 1 ? "x" : ""} prêt${urls.length > 1 ? "s" : ""}. Un clic les réunit en un seul document et ouvre l'impression.`;
  go.textContent = `Imprimer les ${urls.length} bordereau${urls.length > 1 ? "x" : ""}`;
  go.hidden = false;
  linkList(urls);
  go.addEventListener("click", async () => {
    go.disabled = true;
    const state = $("state");
    // Lecture des PDF : Chrome demande une seule fois l'accès aux sites qui hébergent les bordereaux.
    const origins = [...new Set(urls.map((u) => `${new URL(u).origin}/*`))];
    const granted = await chrome.permissions.request({ origins }).catch(() => false);
    if (!granted) {
      state.textContent = "Accès refusé : ouvrez chaque bordereau avec les liens ci-dessous, puis Ctrl + P (Cmd + P sur Mac).";
      go.disabled = false;
      return;
    }
    state.textContent = "Réunion des bordereaux…";
    const { bytes, failed } = await merge(urls);
    const ok = urls.length - failed;
    if (ok === 0) {
      state.textContent = "Vinted n'a renvoyé aucun PDF lisible : ouvrez les bordereaux un par un avec les liens ci-dessous.";
      go.disabled = false;
      return;
    }
    const frame = $("pdf") as HTMLIFrameElement;
    frame.src = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
    frame.hidden = false;
    state.textContent = `${ok} bordereau${ok > 1 ? "x" : ""} réuni${ok > 1 ? "s" : ""}${failed ? ` (${failed} illisible${failed > 1 ? "s" : ""} : liens ci-dessous)` : ""}. Si l'impression ne s'ouvre pas seule : bouton imprimante du document, ou Ctrl + P (Cmd + P).`;
    frame.addEventListener("load", () => setTimeout(() => { try { frame.contentWindow?.print(); } catch { /* bouton du lecteur PDF */ } }, 600), { once: true });
    go.disabled = false;
  });
}
void start();
