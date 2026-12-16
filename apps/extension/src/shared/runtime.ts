import type { BackgroundResponse, ExtensionStatus, ToBackground, ToContent } from "./messages";

export function sendToBackground(msg: ToBackground): Promise<BackgroundResponse> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (res: BackgroundResponse) => {
      if (chrome.runtime.lastError) resolve({ ok: false, code: "runtime", message: chrome.runtime.lastError.message ?? "Erreur" });
      else resolve(res ?? { ok: false, code: "no_response", message: "Pas de réponse" });
    });
  });
}

export async function getStatus(): Promise<ExtensionStatus> {
  const res = await sendToBackground({ type: "status" });
  if (!res.ok) return { paired: false, apiBaseUrl: null, siteUrl: null, orgName: null, scopes: [], lastPingAt: null, lastError: res.message, tokenRejected: false, version: chrome.runtime.getManifest().version, pairedVia: null, vintedAccounts: [] };
  return res.data as ExtensionStatus;
}

export async function activeTab(): Promise<chrome.tabs.Tab | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? null;
}

export function sendToContent(tabId: number, msg: ToContent): Promise<{ ok: boolean; data?: unknown } | null> {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, msg, (res) => {
      if (chrome.runtime.lastError) resolve(null);
      else resolve(res ?? null);
    });
  });
}

/** Message lisible pour une erreur du runtime : après une mise à jour de l'extension, l'onglet doit être rechargé. */
export function runtimeErrorMessage(raw: unknown): string {
  const text = raw instanceof Error ? raw.message : String(raw ?? "");
  if (/context invalidated|receiving end does not exist|message port closed/i.test(text)) return "Selio vient d'être mis à jour : rechargez cette page (touche F5).";
  return text || "Erreur d'extension";
}
