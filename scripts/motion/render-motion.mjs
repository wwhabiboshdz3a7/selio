#!/usr/bin/env node
/**
 * Vidéos en motion design de Selio : des scènes HTML animées (scripts/motion/scenes/<id>.html), rendues image par
 * image puis assemblées en MP4. Ce sont des ANIMATIONS explicatives, pas des captures de l'application : elles sont
 * présentées comme telles partout (champ `animation` de l'aide, jamais `video`).
 *
 *   pnpm motion:video                 # toutes les scènes
 *   pnpm motion:video negociation-ia  # une seule
 *
 * Rendu déterministe : chaque animation CSS de la page est mise en pause puis placée à l'instant exact de l'image
 * (30 images par seconde), quelle que soit la vitesse de la machine. Sortie : apps/web/public/motion/<id>.mp4
 * (H.264, sans son, 1920×1080) et <id>.jpg (affiche, à l'instant `data-poster` de la scène).
 * Prérequis : Chromium de Playwright (préinstallé ici) et ffmpeg.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const ROOT = resolve(new URL("../..", import.meta.url).pathname);
const SCENES = join(ROOT, "scripts/motion/scenes");
const OUT = join(ROOT, "apps/web/public/motion");
const FPS = 30;

const only = process.argv.slice(2);
const ids = readdirSync(SCENES).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\.html$/, "")).filter((id) => only.length === 0 || only.includes(id));
if (ids.length === 0) {
  console.error(`Aucune scène trouvée (${only.join(", ")}).`);
  process.exit(1);
}
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {});
const summary = [];
for (const id of ids) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 });
  await page.goto(pathToFileURL(join(SCENES, `${id}.html`)).href);
  await page.evaluate(() => document.fonts.ready);
  const { duration, poster } = await page.evaluate(() => ({ duration: Number(document.body.dataset.duration), poster: Number(document.body.dataset.poster ?? 0) }));
  if (!Number.isFinite(duration) || duration <= 0) throw new Error(`${id} : data-duration manquant sur <body>.`);
  // Toutes les animations en pause : le temps est piloté image par image.
  await page.evaluate(() => { for (const a of document.getAnimations()) a.pause(); });
  const seek = (ms) => page.evaluate((t) => { for (const a of document.getAnimations()) a.currentTime = t; }, ms);
  const dir = mkdtempSync(join(tmpdir(), `motion-${id}-`));
  const frames = Math.round((duration / 1000) * FPS);
  for (let i = 0; i < frames; i++) {
    await seek((i * 1000) / FPS);
    await page.screenshot({ path: join(dir, `${String(i).padStart(5, "0")}.jpg`), type: "jpeg", quality: 92 });
    if (i % 150 === 0) process.stdout.write(`${id} : ${i}/${frames}\r`);
  }
  await seek(poster);
  await page.screenshot({ path: join(OUT, `${id}.jpg`), type: "jpeg", quality: 85 });
  await page.close();
  const mp4 = join(OUT, `${id}.mp4`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(dir, "%05d.jpg"), "-c:v", "libx264", "-preset", "slow", "-crf", "27", "-pix_fmt", "yuv420p", "-movflags", "+faststart", mp4]);
  rmSync(dir, { recursive: true, force: true });
  summary.push({ id, seconds: Math.round(duration / 1000), ko: Math.round(statSync(mp4).size / 1024) });
}
await browser.close();
for (const s of summary) console.log(`${s.id} : ${s.seconds} s, ${s.ko} Ko → apps/web/public/motion/${s.id}.mp4`);
