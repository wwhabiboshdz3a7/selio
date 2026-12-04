#!/usr/bin/env node
/**
 * Vidéos des tutoriels de Selio : VRAIES captures de l'application, tournées dans la démonstration (données fictives),
 * avec une légende à l'écran. Jamais de vidéo inventée : si un écran change, on relance ce script.
 *
 *   pnpm --filter @selio/web build && pnpm tutos:video            # toutes
 *   pnpm tutos:video tuto-annonce-studio                         # une seule
 *
 * Sortie : apps/web/public/tutos/<id>.mp4 (H.264, sans son) et <id>.jpg (affiche). Les durées sont affichées à la fin :
 * les reporter dans le champ `video` de la question correspondante (packages/domain/src/help.ts).
 * Prérequis : Chromium de Playwright (préinstallé ici) et ffmpeg.
 */
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const ROOT = resolve(new URL("../..", import.meta.url).pathname);
const OUT = join(ROOT, "apps/web/public/tutos");
const PORT = 4179;
const BASE = `http://127.0.0.1:${PORT}`;
const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Légende en bas de l'écran (reposée après chaque navigation). */
async function caption(page, text) {
  await page.evaluate((t) => {
    let el = document.getElementById("selio-tuto-caption");
    if (!el) {
      el = document.createElement("div");
      el.id = "selio-tuto-caption";
      Object.assign(el.style, {
        position: "fixed", left: "0", right: "0", top: "auto", bottom: "16px", margin: "0 auto", width: "fit-content", zIndex: "2147483647",
        maxWidth: "min(calc(100vw - 24px), 900px)", padding: window.innerWidth < 600 ? "10px 14px" : "14px 22px", borderRadius: "14px", background: "rgba(21,19,27,0.92)",
        color: "#fff", font: `600 ${window.innerWidth < 600 ? 16 : 20}px/1.35 Inter, system-ui, sans-serif`, textAlign: "center", boxShadow: "0 8px 30px rgba(0,0,0,.35)",
        pointerEvents: "none",
      });
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);
  await wait(1800 + text.length * 25);
}

/** Montre l'élément (cadre violet), puis clique : on voit où toucher. */
async function tap(locator, { pause = 700 } = {}) {
  await locator.scrollIntoViewIfNeeded();
  await locator.evaluate((el) => { el.style.outline = "4px solid #7c3aed"; el.style.outlineOffset = "3px"; });
  await wait(pause);
  await locator.evaluate((el) => { el.style.outline = ""; el.style.outlineOffset = ""; });
  await locator.click();
}

async function openDemo(page, vers) {
  await page.goto(`${BASE}/demo?vers=${vers}`);
  await page.waitForURL((url) => url.pathname === vers, { timeout: 20_000 });
  await page.waitForLoadState("networkidle");
}

async function goto(page, path) {
  await page.goto(`${BASE}${path}`);
  await page.waitForLoadState("networkidle");
}

const TUTOS = {
  "tuto-annonce-studio": {
    viewport: DESKTOP,
    async run(page) {
      await openDemo(page, "/studio");
      await caption(page, "Selio Studio : vos photos deviennent une annonce. Ici, avec des photos d'exemple.");
      await tap(page.getByRole("button", { name: "Essayer avec des photos d'exemple" }));
      await caption(page, "Glissez une photo pour changer l'ordre ; l'étoile choisit la couverture.");
      await tap(page.getByRole("button", { name: "Préparer l'annonce" }));
      await page.getByRole("heading", { name: "Tri des photos" }).waitFor({ timeout: 30_000 });
      await caption(page, "Studio range les photos par article : face, dos, étiquette, mètre ruban.");
      await tap(page.getByRole("button", { name: "Continuer vers l'étiquette" }));
      await caption(page, "La marque, la taille et la référence sont lues sur l'étiquette, avec leur fiabilité.");
      await tap(page.getByRole("button", { name: "Continuer vers les mesures" }));
      await caption(page, "Les mesures viennent du mètre ruban. Jamais de mesure inventée.");
      await tap(page.getByRole("button", { name: "Générer l'annonce" }));
      await page.getByText("Annonce proposée").waitFor({ timeout: 30_000 });
      await caption(page, "Titre, description et prix : relisez, modifiez si besoin.");
      await caption(page, "Prix facultatif : Selio montre la fourchette du marché et prévient si c'est trop haut ou trop bas.");
      await tap(page.getByRole("button", { name: /^Publier( quand même)?$/ }));
      await page.getByRole("heading", { name: "Annonce mise en vente" }).waitFor();
      await caption(page, "C'est en vente. Selio la publie sur Vinted avec l'extension, navigateur ouvert.");
    },
  },
  "gestion-stock-regles": {
    viewport: DESKTOP,
    async run(page) {
      await openDemo(page, "/app");
      await goto(page, "/app/gestion-stock");
      await caption(page, "Gestion de stock intelligente : Selio republie et ajuste vos prix, selon vos règles.");
      await tap(page.getByTestId("stock-rule-add"));
      await caption(page, "Choisissez une catégorie de votre dressing, homme et femme séparés…");
      await caption(page, "…puis après combien de jours la republier. Baisse ou hausse de prix : en option.");
      await page.keyboard.press("Escape");
      await caption(page, "Selio propose aussi des règles toutes prêtes : doudounes 7 jours, jeans 14 jours.");
      await page.getByRole("tab", { name: /Prévu/ }).first().click().catch(() => {});
      await caption(page, "Les onglets Republié, Prévu et En attente montrent tout ce qui se passe.");
    },
  },
  "tuto-filtre-track": {
    viewport: DESKTOP,
    async run(page) {
      await openDemo(page, "/track");
      await caption(page, "Selio Track : les chiffres du marché Vinted sur vos recherches.");
      await caption(page, "En haut : les prix montent ou baissent, et combien d'articles partent.");
      await goto(page, "/track/filtres");
      await caption(page, "Un filtre suivi, c'est une recherche Vinted que Selio regarde toutes les 2 heures.");
      const first = page.locator('a[href^="/track/filtres/"]').first();
      if (await first.count()) {
        await tap(first);
        await page.waitForLoadState("networkidle");
        await caption(page, "La carte du haut le dit en une phrase : vendre maintenant, ou attendre.");
      }
      await goto(page, "/track/niches");
      await caption(page, "Le scan de niche note une marque et une catégorie sur 100.");
    },
  },
  "messages-favoris": {
    viewport: DESKTOP,
    async run(page) {
      await openDemo(page, "/app");
      await goto(page, "/app/automatisation/favoris");
      await caption(page, "Messages aux favoris : un acheteur met un article en favori, Selio lui écrit avec une petite remise.");
      await caption(page, "Réglez quand écrire, la remise (jamais plus de 40 %) et le message.");
      const rules = page.getByTestId("favorite-type-rules");
      await rules.scrollIntoViewIfNeeded();
      await caption(page, "Par type d'article : une doudoune et un t-shirt ne se négocient pas pareil.");
      const select = rules.getByRole("combobox", { name: "Type d'article de votre dressing" });
      const options = await select.locator("option").evaluateAll((os) => os.map((o) => ({ value: o.value, label: o.textContent ?? "" })));
      const pick = options.find((o) => /^(Jean|Doudoune|Pull)/.test(o.label)) ?? options[0];
      if (pick) await select.selectOption(pick.value);
      await tap(rules.getByTestId("favorite-type-add"));
      const rule = rules.getByTestId("favorite-type-rule").first();
      await caption(page, "Pour ce type : écrire ou non, et sa propre remise…");
      const preset = rule.getByRole("button", { name: /Prendre la réponse type/ });
      if (await preset.count()) await tap(preset);
      await caption(page, "…et une réponse type prête, à modifier si besoin. Puis « Enregistrer ».");
    },
  },
  "tuto-relances-republication": {
    viewport: DESKTOP,
    async run(page) {
      await openDemo(page, "/app");
      await goto(page, "/app/automatisation/relances");
      await caption(page, "Relances : un acheteur ne répond plus depuis 24 h ? Une seule relance, sans prix.");
      const sw = page.getByTestId("follow-up-settings").getByRole("switch").first();
      await sw.evaluate((el) => { el.style.outline = "4px solid #7c3aed"; el.style.outlineOffset = "3px"; });
      await caption(page, "Allumez « Relancer après 24 h sans réponse » et relisez le message.");
      await page.getByTestId("account-scope-followUps").scrollIntoViewIfNeeded();
      await caption(page, "Choisissez les comptes concernés. Les dernières relances s'affichent juste en dessous.");
      await goto(page, "/app/gestion-stock");
      await caption(page, "La republication de vos annonces, elle, se règle dans la gestion de stock.");
    },
  },
  "tuto-installer-telephone": {
    viewport: PHONE,
    async run(page) {
      await openDemo(page, "/app");
      await caption(page, "Sur iPhone : Safari › Partager › « Sur l'écran d'accueil ». Sur Android : menu › « Installer ».");
      await caption(page, "Ouvrez ensuite Selio depuis sa nouvelle icône.");
      await goto(page, "/app/settings/notifications");
      await caption(page, "Pour les alertes : Paramètres › Notifications.");
      const allow = page.getByRole("button", { name: /Autoriser les notifications|Activer les alertes/ }).first();
      if (await allow.count()) {
        await allow.scrollIntoViewIfNeeded();
        await page.evaluate(() => window.scrollBy(0, 160));
        await allow.evaluate((el) => { el.style.outline = "4px solid #7c3aed"; el.style.outlineOffset = "3px"; });
      }
      await caption(page, "Touchez ce bouton pour activer les alertes…");
      const test = page.getByRole("button", { name: /notification de test/ }).first();
      if (await test.count()) {
        await test.evaluate((el) => { el.style.outline = "4px solid #7c3aed"; el.style.outlineOffset = "3px"; });
        await page.evaluate(() => window.scrollBy(0, 120));
      }
      await caption(page, "…puis envoyez une notification de test pour vérifier.");
    },
  },
  "tuto-tout-connecter": {
    viewport: DESKTOP,
    async run(page) {
      await openDemo(page, "/app");
      await goto(page, "/app/accounts");
      await caption(page, "1. Comptes : reliez votre compte Vinted (Vente, Achat ou Perso).");
      await goto(page, "/app/onboarding");
      await caption(page, "2. Installez l'extension Selio dans Chrome : elle relie Vinted à Selio, sans mot de passe.");
      await goto(page, "/app/automatisation");
      await caption(page, "3. Automatisation : chaque bloc dit s'il est allumé, et où il tourne.");
      await goto(page, "/app/automatisation/favoris");
      await caption(page, "4. Messages aux favoris : la remise, le message, et une règle par type d'article.");
      await goto(page, "/app/automatisation/relances");
      await caption(page, "5. Relances : un seul message après 24 h sans réponse.");
      await goto(page, "/app/gestion-stock");
      await caption(page, "6. Gestion de stock : vos règles de republication par catégorie.");
      await caption(page, "Ordinateur éteint ? Selio Cloud prend le relais (offre Agence).");
    },
  },
};

async function startServer() {
  const proc = spawn("pnpm", ["--filter", "@selio/web", "exec", "vite", "preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], { cwd: ROOT, stdio: "ignore" });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) return proc; } catch { /* pas encore prêt */ }
    await wait(500);
  }
  proc.kill();
  throw new Error("Le site ne démarre pas : lancez d'abord pnpm --filter @selio/web build");
}

async function record(browser, id, tuto) {
  const dir = mkdtempSync(join(tmpdir(), "selio-tuto-"));
  const context = await browser.newContext({ viewport: tuto.viewport, recordVideo: { dir, size: tuto.viewport }, locale: "fr-FR", reducedMotion: "no-preference" });
  const page = await context.newPage();
  const started = Date.now();
  try {
    await tuto.run(page);
    await wait(1200);
  } finally {
    await context.close();
  }
  const seconds = Math.round((Date.now() - started) / 1000);
  const webm = await page.video().path();
  const mp4 = join(OUT, `${id}.mp4`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", webm, "-c:v", "libx264", "-preset", "slow", "-crf", "30", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", mp4]);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", "2", "-i", mp4, "-frames:v", "1", "-q:v", "6", join(OUT, `${id}.jpg`)]);
  rmSync(dir, { recursive: true, force: true });
  return { id, seconds, size: statSync(mp4).size };
}

const only = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const server = await startServer();
const browser = await chromium.launch();
try {
  for (const [id, tuto] of Object.entries(TUTOS)) {
    if (only.length && !only.includes(id)) continue;
    const r = await record(browser, id, tuto);
    console.log(`${r.id} : ${r.seconds} s, ${(r.size / 1024).toFixed(0)} Ko`);
  }
} finally {
  await browser.close();
  server.kill();
}
