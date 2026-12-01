// Copie le manifeste, les icônes et les locales dans dist/ et corrige les chemins HTML générés par Vite.
// Le manifeste construit reçoit la configuration du build (buildManifest) : origine HTTPS de l'API Selio
// (VITE_DEFAULT_API_BASE_URL) dans host_permissions, origine HTTPS du site Selio (VITE_SELIO_SITE_URL) pour le
// script d'association automatique. Sans elles : manifeste de développement (localhost).
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildManifest, escapeNoncharacters, hasNoncharacters } from "./pack-lib.mjs";

const dist = new URL("../dist/", import.meta.url).pathname;
mkdirSync(dist, { recursive: true });
cpSync(new URL("../public/", import.meta.url).pathname, dist, { recursive: true });
const base = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
base.version = pkg.version;
const manifest = buildManifest(base, { apiBaseUrl: (process.env.VITE_DEFAULT_API_BASE_URL ?? "").trim(), siteUrl: (process.env.VITE_SELIO_SITE_URL ?? "").trim() });
writeFileSync(join(dist, "manifest.json"), JSON.stringify(manifest, null, 2));
for (const f of ["popup.html", "options.html"]) {
  if (!existsSync(join(dist, f)) && existsSync(join(dist, "src", f))) renameSync(join(dist, "src", f), join(dist, f));
}
// Non-caractères Unicode écrits tels quels par le minificateur : Chrome refuserait de charger le script de contenu
// (« It isn't UTF-8 encoded ») et donc toute l'extension. Réécrits en séquences d'échappement (même code).
const walk = (dir) => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : [join(dir, name)]));
for (const file of walk(dist).filter((f) => f.endsWith(".js"))) {
  const code = readFileSync(file, "utf8");
  if (hasNoncharacters(code)) writeFileSync(file, escapeNoncharacters(code));
  if (hasNoncharacters(readFileSync(file, "utf8"))) {
    console.error(`Non-caractère Unicode restant dans ${file}`);
    process.exit(1);
  }
}
for (const f of ["popup.html", "options.html", "background.js", "content.js", "selio-site.js", "manifest.json", "build-id.json", "icons/icon-128.png"]) {
  if (!existsSync(join(dist, f))) {
    console.error(`Fichier manquant dans dist : ${f}`);
    process.exit(1);
  }
}
console.info("Extension prête : apps/extension/dist (installation non empaquetée, voir docs/EXTENSION-INSTALL.md)");
