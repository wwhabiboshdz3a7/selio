// Extension Chrome servie par le site public : construit apps/extension avec l'adresse de l'API et celle du site
// fixées au build, puis écrit apps/web/dist/extension/selio-extension.zip (et sa fiche .json : version, taille,
// empreinte), à télécharger depuis l'application (Démarrage, Comptes Vinted). Rien n'est committé : le zip est refait
// à chaque build Netlify de la cible « public ». Sans dépendance : archive écrite par
// apps/extension/scripts/pack-lib.mjs (deflate de Node).
//
// - Adresse de l'API : VITE_API_BASE_URL, sinon URL (adresse du site fournie par Netlify). En HTTPS, son origine est
//   déclarée dans host_permissions : l'association automatique n'a besoin d'aucune autorisation de plus.
// - Adresse du site Selio : SELIO_SITE_URL, sinon URL (Netlify). En HTTPS, le script d'association automatique
//   (selio-site.js) n'est déclaré QUE pour cette origine.
// - LISEZ-MOI.txt à la racine du zip : « choisissez le dossier qui contient manifest.json ».
// À lancer APRÈS le build du site (Vite vide apps/web/dist).
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createZip, installReadme, isPackable, storeManifest } from "../../extension/scripts/pack-lib.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const extDist = join(root, "apps/extension/dist");
const webDist = join(root, "apps/web/dist");
const out = join(webDist, "extension");

if (!existsSync(join(webDist, "index.html"))) {
  console.error("✗ apps/web/dist/index.html introuvable : construisez d'abord le site (pnpm build:web).");
  process.exit(1);
}

const apiBase = (process.env.VITE_API_BASE_URL || process.env.URL || "").trim().replace(/\/+$/, "");
const siteUrl = (process.env.SELIO_SITE_URL || process.env.URL || "").trim().replace(/\/+$/, "");
execSync("pnpm --filter @selio/extension build", {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, ...(apiBase ? { VITE_DEFAULT_API_BASE_URL: apiBase } : {}), ...(siteUrl ? { VITE_SELIO_SITE_URL: siteUrl } : {}) },
});

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const full = join(dir, name);
  return statSync(full).isDirectory() ? walk(full) : [relative(extDist, full).split("\\").join("/")];
});
const files = walk(extDist).filter(isPackable).sort();
const built = JSON.parse(readFileSync(join(extDist, "manifest.json"), "utf8"));
// Site en HTTPS : les origines locales de développement sont retirées (accès, script du site) ; l'accès déclaré se
// limite à l'API Selio, le script d'association au site Selio.
let manifest = built;
if (/^https:\/\//.test(apiBase) || /^https:\/\//.test(siteUrl)) {
  manifest = storeManifest(built, { ...(/^https:\/\//.test(apiBase) ? { apiOrigin: new URL(apiBase).origin } : {}), ...(/^https:\/\//.test(siteUrl) ? { siteOrigin: new URL(siteUrl).origin } : {}) });
}

const entries = files.map((name) => ({ name, data: name === "manifest.json" ? Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`) : readFileSync(join(extDist, name)) }));
entries.push({ name: "LISEZ-MOI.txt", data: Buffer.from(installReadme(manifest.version), "utf8") });
const zip = createZip(entries);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "selio-extension.zip"), zip);
const info = { name: "selio-extension.zip", version: manifest.version, bytes: zip.length, sha256: createHash("sha256").update(zip).digest("hex"), apiBaseUrl: apiBase || null, siteUrl: siteUrl || null, builtAt: new Date().toISOString() };
writeFileSync(join(out, "selio-extension.json"), `${JSON.stringify(info, null, 2)}\n`);
console.info(`✓ apps/web/dist/extension/selio-extension.zip — ${entries.length} fichiers, ${(zip.length / 1024).toFixed(1)} Ko, version ${info.version}, API ${apiBase || "à saisir dans les options"}, site ${siteUrl || "localhost seulement"}`);
