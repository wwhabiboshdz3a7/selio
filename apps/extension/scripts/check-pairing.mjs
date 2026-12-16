/* global chrome */
// Vérification dans un vrai Chromium : l'extension construite (dist/, build de développement : script du site Selio
// sur localhost et 127.0.0.1) se relie TOUTE SEULE à une fausse page Selio locale, sans jeton tapé.
// - http://127.0.0.1:<port>/app : fausse application Selio (même protocole que apps/web/src/lib/extension-bridge.ts)
//   et fausse API (/api/extension-tokens/auto, /api/ext/ping, /api/ext/token/revoke) ;
// - http://127.0.0.2:<port>/app : même page sur une origine NON déclarée : l'extension n'y est pas, rien n'est relié.
// Usage : pnpm build && node scripts/check-pairing.mjs   (Chromium de Playwright requis ; aucun accès réseau extérieur)
import { chromium } from "@playwright/test";
import { createServer } from "node:http";

const dist = new URL("../dist", import.meta.url).pathname;
const SECRET = "slx_test1.0123456789abcdefABCDEF0123456789";
const issued = [];
const revoked = [];

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Selio (page de test locale)</title></head><body>
<h1>Selio — page de test</h1><p id="state">attente</p>
<script>
  const origin = location.origin;
  let tries = 0;
  window.__result = null;
  const state = (s) => { document.getElementById("state").textContent = s; };
  window.addEventListener("message", async (ev) => {
    if (ev.source !== window || ev.origin !== origin) return;
    const d = ev.data;
    if (!d || d.source !== "selio-extension") return;
    if (d.type === "hello") {
      if (d.paired) { window.__result = { status: "paired", hello: d }; state("reliée"); return; }
      if (tries++) return;
      state("liaison");
      const r = await fetch("/api/extension-tokens/auto", { method: "POST", headers: { "content-type": "application/json" }, body: "{}", credentials: "include" });
      let secret = (await r.json()).secret;
      window.postMessage({ source: "selio-app", type: "pair", requestId: "req-000001", token: secret, apiBaseUrl: origin }, origin);
      secret = null;
    }
    if (d.type === "pairResult") { window.__result = { status: d.ok ? "paired" : "error", code: d.code, orgName: d.orgName }; state(d.ok ? "reliée" : "erreur"); }
  });
  const ping = () => window.postMessage({ source: "selio-app", type: "ping" }, origin);
  ping(); setTimeout(ping, 800); setTimeout(ping, 2000);
  setTimeout(() => { if (!window.__result) window.__result = { status: document.documentElement.getAttribute("data-selio-extension") ? "detected" : "absent" }; }, 4000);
</script></body></html>`;

const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const json = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
  if (url.pathname === "/app") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(PAGE); }
  if (url.pathname === "/api/extension-tokens/auto" && req.method === "POST") { issued.push(req.headers.host); return json(201, { secret: SECRET, tokenId: "t1", expiresAt: "2027-01-01T00:00:00.000Z" }); }
  if (url.pathname === "/api/ext/ping") return req.headers.authorization === `Bearer ${SECRET}` ? json(200, { ok: true, orgId: "org-test", orgName: "Boutique de test", scopes: ["capture:items", "read:rules", "draft:messages", "sync:conversations"] }) : json(401, { error: { code: "unauthorized", message: "Jeton refusé" } });
  if (url.pathname === "/api/ext/vinted-accounts") return json(200, []);
  if (url.pathname === "/api/ext/token/revoke") { revoked.push(req.headers.authorization); res.writeHead(204); return res.end(); }
  json(404, { error: { code: "not_found" } });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const other = createServer(server.listeners("request")[0]);
await new Promise((r) => other.listen(port, "127.0.0.2", r));

const ctx = await chromium.launchPersistentContext("", {
  headless: true,
  channel: "chromium",
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
  // Chromium récent n'accepte plus « --load-extension » : l'extension est chargée par le protocole DevTools
  // (Extensions.loadUnpacked), comme « Charger l'extension non empaquetée » — qui refuse aussi un script de
  // contenu illisible (« It isn't UTF-8 encoded »).
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, "--enable-unsafe-extension-debugging"],
});
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "✓" : "✗"} ${label}`); if (!ok) failures++; };
try {
  let [sw] = ctx.serviceWorkers();
  if (!sw) {
    const cdp = await ctx.browser().newBrowserCDPSession();
    const { id } = await cdp.send("Extensions.loadUnpacked", { path: dist });
    console.log(`✓ extension chargée dans Chromium (id ${id})`);
    sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 15000 }));
  }
  const read = () => sw.evaluate(async () => (await chrome.storage.local.get("selio")).selio ?? null);

  // 1. Origine non déclarée : l'extension n'y est pas (le script du site n'est déclaré que pour Selio).
  const evil = await ctx.newPage();
  await evil.goto(`http://127.0.0.2:${port}/app`);
  await evil.waitForFunction(() => window.__result !== null, null, { timeout: 15000 });
  const evilResult = await evil.evaluate(() => window.__result);
  check(evilResult.status === "absent", `origine non déclarée (127.0.0.2) : extension absente (${evilResult.status})`);
  check(issued.length === 0 && (await read())?.token == null, "aucun jeton demandé ni enregistré depuis cette origine");
  await evil.close();

  // 2. Fausse page Selio sur 127.0.0.1 : association automatique, sans rien taper.
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/app`);
  await page.waitForFunction(() => window.__result !== null, null, { timeout: 20000 });
  const result = await page.evaluate(() => window.__result);
  check(result.status === "paired" && result.orgName === "Boutique de test", `page Selio locale : extension reliée automatiquement (${JSON.stringify(result)})`);
  const stored = await read();
  check(stored?.token === SECRET && stored?.pairedVia === "site" && stored?.orgId === "org-test" && stored?.siteUrl === `http://127.0.0.1:${port}`, "jeton gardé dans le stockage de l'extension (service worker), organisation et site enregistrés");
  const version = await sw.evaluate(() => chrome.runtime.getManifest().version);
  check(await page.evaluate(() => document.documentElement.getAttribute("data-selio-extension")) === version, `page marquée par l'extension (version ${version})`);
  check(!(await page.content()).includes(SECRET) && (await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage))).indexOf("slx_") === -1, "jeton jamais affiché ni gardé dans le stockage du site");
  // 3. Rechargement : déjà reliée, aucun nouveau jeton.
  await page.reload();
  await page.waitForFunction(() => window.__result !== null, null, { timeout: 20000 });
  check((await page.evaluate(() => window.__result)).status === "paired" && issued.length === 1, `rechargement : déjà reliée, aucun nouveau jeton (${issued.length} demandé)`);

  // 4. Repli manuel : Options › Dissocier, puis « Relier avec un jeton (secours) » : jeton collé, « Relier ».
  const extId = new URL(sw.url()).host;
  const opts = await ctx.newPage();
  await opts.goto(`chrome-extension://${extId}/options.html`);
  await opts.getByTestId("row-selio").waitFor();
  check((await opts.getByTestId("row-selio").getAttribute("data-ok")) === "oui", "écran d'état des Options : compte Selio connecté");
  await opts.getByRole("button", { name: "Dissocier" }).click();
  await opts.getByTestId("manual-pairing").waitFor();
  check((await read())?.token == null && revoked.length === 1, "Dissocier : jeton effacé et révoqué auprès de l'API");
  await opts.locator("[data-testid=manual-pairing] summary").click();
  await opts.getByTestId("manual-token-input").fill(SECRET);
  await opts.getByLabel("Adresse de Selio").fill(`http://127.0.0.1:${port}`);
  await opts.getByTestId("manual-pair").click();
  await opts.waitForFunction(() => document.querySelector("[data-testid=row-selio]")?.getAttribute("data-ok") === "oui", null, { timeout: 15000 });
  const manual = await read();
  check(manual?.token === SECRET && manual?.pairedVia === "manual" && manual?.orgName === "Boutique de test", "repli manuel : jeton collé dans les Options, extension reliée (pairedVia = manual)");
  check((await opts.getByTestId("row-version").innerText()).includes(version), "écran d'état : version affichée");
} finally {
  await ctx.close();
  server.close();
  other.close();
}
if (failures) { console.error(`${failures} vérification(s) en échec`); process.exit(1); }
console.log("Association automatique (sans jeton tapé) et repli manuel par jeton vérifiés dans Chromium.");
