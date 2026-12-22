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

/** PDF, PNG ou JPG d'après les premiers octets (les bordereaux de Vinted existent dans les trois). */
export function formatOf(b: Uint8Array): "pdf" | "png" | "jpg" | null {
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return "pdf";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0xff && b[1] === 0xd8) return "jpg";
  return null;
}

/** 100 × 150 mm en points PDF (format des imprimantes thermiques). */
const THERMAL: [number, number] = [283.46, 425.2];

async function merge(urls: string[], thermal: boolean): Promise<{ bytes: Uint8Array; failed: number }> {
  const out = await PDFDocument.create();
  let failed = 0;
  for (const u of urls) {
    try {
      const r = await fetch(u, { credentials: "include" });
      const buf = new Uint8Array(await r.arrayBuffer());
      const kind = formatOf(buf);
      if (!r.ok || !kind) { failed++; continue; }
      if (kind === "pdf") {
        const src = await PDFDocument.load(buf, { ignoreEncryption: true });
        if (thermal) {
          // Chaque page du bordereau est réduite pour tenir sur une étiquette 100 × 150 mm, sans déformation.
          for (const page of await out.embedPages(src.getPages())) {
            const [w, h] = THERMAL;
            const k = Math.min((w - 8) / page.width, (h - 8) / page.height);
            out.addPage([w, h]).drawPage(page, { x: (w - page.width * k) / 2, y: (h - page.height * k) / 2, width: page.width * k, height: page.height * k });
          }
        } else for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
      } else {
        // Bordereau en image (certains transporteurs) : posé sur une page A5, sans déformation.
        const img = kind === "png" ? await out.embedPng(buf) : await out.embedJpg(buf);
        const [w, h] = thermal ? THERMAL : [419.53, 595.28];
        const k = Math.min((w - 24) / img.width, (h - 24) / img.height);
        out.addPage([w, h]).drawImage(img, { x: (w - img.width * k) / 2, y: (h - img.height * k) / 2, width: img.width * k, height: img.height * k });
      }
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
  $("fmt").hidden = false;
  linkList(urls);
  go.addEventListener("click", async () => {
    go.disabled = true;
    const state = $("state");
    // Lecture des PDF : Chrome demande une seule fois l'accès aux sites qui hébergent les bordereaux.
    const origins = [...new Set(urls.map((u) => `${new URL(u).origin}/*`))];
    const granted = (await chrome.permissions.contains({ origins }).catch(() => false)) || (await chrome.permissions.request({ origins }).catch(() => false));
    if (!granted) {
      state.textContent = "Accès refusé : ouvrez chaque bordereau avec les liens ci-dessous, puis Ctrl + P (Cmd + P sur Mac).";
      go.disabled = false;
      return;
    }
    state.textContent = "Réunion des bordereaux…";
    const thermal = (document.querySelector<HTMLInputElement>('input[name="fmt"]:checked')?.value ?? "A4") === "THERMAL";
    const { bytes, failed } = await merge(urls, thermal);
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
