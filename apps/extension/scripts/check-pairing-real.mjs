/* global chrome */
// Vérification de bout en bout contre la VRAIE API et le VRAI site Selio (lancés en local), dans un vrai Chromium :
//   1. inscription d'un compte de test, page Démarrage : l'extension se relie toute seule (POST /api/extension-tokens/auto) ;
//   2. Options › Dissocier, puis repli manuel : jeton créé sur le site (« Relier avec un jeton (secours) »,
//      POST /api/extension-tokens), collé dans les Options de l'extension › « Relier ».
// Prérequis : API (pnpm dev:api) et site (VITE_API_BASE_URL=http://127.0.0.1:5173 pnpm dev) lancés, extension
// construite avec VITE_DEFAULT_API_BASE_URL=http://127.0.0.1:5173 (pnpm build).
// Usage : SITE=http://127.0.0.1:5173 node scripts/check-pairing-real.mjs
import { chromium } from "@playwright/test";

const dist = new URL("../dist", import.meta.url).pathname;
const SITE = (process.env.SITE ?? "http://127.0.0.1:5173").replace(/\/+$/, "");
const ctx = await chromium.launchPersistentContext("", {
  headless: true,
  channel: "chromium",
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
  args: ["--no-proxy-server", `--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
});
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "✓" : "✗"} ${label}`); if (!ok) failures++; };
try {
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  const read = () => sw.evaluate(async () => (await chrome.storage.local.get("selio")).selio ?? null);
  const page = await ctx.newPage();
  await page.goto(`${SITE}/`);
  const email = `test-${Date.now()}@exemple.fr`;
  const status = await page.evaluate(async (email) => (await fetch("/api/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "motdepasse-test-123", displayName: "Test", orgName: "Boutique de test" }) })).status, email);
  check(status === 201, `inscription d'un compte de test (${status})`);

  // 1. Liaison automatique.
  const auto = page.waitForResponse((r) => r.url().endsWith("/api/extension-tokens/auto"), { timeout: 20000 }).catch(() => null);
  await page.goto(`${SITE}/app/onboarding`);
  const autoRes = await auto;
  check(autoRes?.status() === 201, `jeton créé par le site (POST /api/extension-tokens/auto : ${autoRes?.status() ?? "aucune requête"})`);
  let stored = null;
  for (let i = 0; i < 40 && !stored?.token; i++) { await page.waitForTimeout(250); stored = await read(); }
  check(Boolean(stored?.token) && stored?.pairedVia === "site" && stored?.orgName === "Boutique de test", "liaison automatique : extension reliée à l'organisation, sans jeton tapé");

  // 2. Repli manuel.
  const opts = await ctx.newPage();
  await opts.goto(`chrome-extension://${extId}/options.html`);
  await opts.getByRole("button", { name: "Dissocier" }).click();
  await opts.getByTestId("manual-pairing").waitFor();
  check((await read())?.token == null, "Options › Dissocier : jeton effacé (et révoqué)");
  // Panne simulée de la liaison automatique (serveur pas à jour : route absente) : message clair, repli proposé.
  await page.route("**/api/extension-tokens/auto", (r) => r.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "not_found", message: "Route inconnue" } }) }));
  await page.goto(`${SITE}/app`);
  await page.getByTestId("extension-pair-alert").waitFor({ timeout: 20000 });
  check(true, "encart « Extension Selio » affiché sur les pages de l'application");
  const st = page.getByTestId("extension-status").first();
  await st.waitFor({ timeout: 20000 });
  await page.waitForFunction(() => document.querySelector("[data-testid=extension-status]")?.getAttribute("data-status") === "error", null, { timeout: 20000 });
  check((await st.innerText()).includes("n'est pas à jour"), "panne de la liaison automatique : message clair (« Le serveur Selio n'est pas à jour… »)");
  const box = page.getByTestId("manual-token").first();
  await box.waitFor({ timeout: 20000 });
  await box.locator("summary").click();
  await page.getByTestId("manual-token-create").first().click();
  const secret = (await page.getByTestId("manual-token-secret").first().innerText({ timeout: 15000 })).trim();
  check(/^slx_[a-z0-9]{4,8}\.[A-Za-z0-9_-]{16,}$/.test(secret), "site : jeton de secours créé et affiché une fois");
  await opts.reload();
  await opts.locator("[data-testid=manual-pairing] summary").click();
  await opts.getByTestId("manual-token-input").fill(secret);
  await opts.getByLabel("Adresse de Selio").fill(SITE);
  await opts.getByTestId("manual-pair").click();
  await opts.waitForFunction(() => document.querySelector("[data-testid=row-selio]")?.getAttribute("data-ok") === "oui", null, { timeout: 15000 });
  stored = await read();
  check(stored?.pairedVia === "manual" && stored?.orgName === "Boutique de test", "repli manuel : jeton collé dans les Options, extension reliée");
} finally {
  await ctx.close();
}
if (failures) { console.error(`${failures} vérification(s) en échec`); process.exit(1); }
console.log("Liaison automatique et repli manuel vérifiés contre la vraie API.");
