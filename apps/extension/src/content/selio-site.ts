import { runtimeErrorMessage } from "../shared/runtime";
import { EXT_SOURCE, PRESENCE_ATTRIBUTE, fromSelioPage, selioPatternsOf, urlMatchesAnyPattern, type SiteHello, type SitePairResult } from "../shared/site-bridge";
import type { BackgroundResponse, ToBackground } from "../shared/messages";

/**
 * Script de l'extension sur le site Selio (monde isolé, cadre principal seulement, origines déclarées dans le
 * manifeste). Il ne fait que trois choses :
 * - signaler la présence de l'extension à l'application (attribut sur <html>, réponse `hello` à un `ping`) ;
 * - transmettre au service worker le jeton que l'application connectée lui remet (`pair`), puis rendre le
 *   résultat — jamais le jeton — à la page ;
 * - « Activer l'extension » : demander au service worker d'ouvrir la page où le navigateur donne l'autorisation.
 * Tout message d'une autre fenêtre (cadre, fenêtre ouverte) ou d'une autre origine est ignoré.
 */
function boot(): void {
  // Injecté à nouveau après une installation ou une mise à jour : une seule instance vivante par page.
  const w = window as unknown as { __selioSiteBridge?: string };
  if (w.__selioSiteBridge === chrome.runtime.id) return;
  w.__selioSiteBridge = chrome.runtime.id;
  const origin = window.location.origin;
  const manifest = chrome.runtime.getManifest() as chrome.runtime.Manifest & { content_scripts?: { matches?: string[]; js?: string[] }[] };
  // Double garde : le manifeste limite déjà ce script aux origines du site Selio.
  if (window.top !== window || !urlMatchesAnyPattern(window.location.href, selioPatternsOf(manifest))) return;
  document.documentElement.setAttribute(PRESENCE_ATTRIBUTE, manifest.version);

  const toPage = (msg: SiteHello | SitePairResult) => window.postMessage(msg, origin);
  const send = (msg: ToBackground) =>
    new Promise<BackgroundResponse>((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res: BackgroundResponse) => {
          if (chrome.runtime.lastError) resolve({ ok: false, code: "runtime", message: runtimeErrorMessage(chrome.runtime.lastError.message) });
          else resolve(res ?? { ok: false, code: "no_response", message: "Pas de réponse de l'extension" });
        });
      } catch (e) {
        resolve({ ok: false, code: "runtime", message: runtimeErrorMessage(e) });
      }
    });

  const hello = async () => {
    const res = await send({ type: "siteStatus" });
    const d = (res.ok ? res.data : null) as { paired: boolean; orgId: string | null; rejected: boolean; needsPermission: boolean } | null;
    toPage({ source: EXT_SOURCE, type: "hello", version: manifest.version, paired: d?.paired ?? false, orgId: d?.orgId ?? null, rejected: d?.rejected ?? false, needsPermission: d?.needsPermission ?? false });
  };

  let busy = false;
  const onMessage = (ev: MessageEvent) => {
    // Ancienne copie du script après une mise à jour : l'extension ne l'écoute plus, elle se retire sans répondre.
    if (!chrome.runtime?.id) {
      window.removeEventListener("message", onMessage);
      return;
    }
    if (ev.source !== window || ev.origin !== origin) return;
    const parsed = fromSelioPage.safeParse(ev.data);
    if (!parsed.success) return;
    const m = parsed.data;
    if (m.type === "ping") {
      void hello();
      return;
    }
    if (busy) return;
    busy = true;
    const run = m.type === "pair" ? send({ type: "sitePair", apiBaseUrl: m.apiBaseUrl, token: m.token }) : send({ type: "siteActivate" });
    void run.then((res) => {
      busy = false;
      toPage({ source: EXT_SOURCE, type: "pairResult", requestId: m.requestId, ok: res.ok, code: res.ok ? null : res.code, message: res.ok ? null : res.message, orgName: res.ok ? ((res.data as { orgName?: string } | null)?.orgName ?? null) : null });
    });
  };
  window.addEventListener("message", onMessage);
  void hello();
}

boot();
