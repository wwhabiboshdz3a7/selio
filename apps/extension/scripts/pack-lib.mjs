// Préparation du paquet Chrome Web Store : manifeste de publication, contrôles et archive ZIP.
// Fonctions pures (testées dans test/pack.test.ts) ; le script pack.mjs les enchaîne sur dist/.
// Rien n'est publié ici : la publication se fait à la main, par Ibrahim (docs/WEB-STORE.md).
import { deflateRawSync } from "node:zlib";

/** Limites de la fiche et du manifeste imposées par le Chrome Web Store. */
export const CWS_LIMITS = { nameMax: 75, shortNameMax: 12, descriptionMax: 132 };

/**
 * Permissions autorisées, chacune justifiée dans store/justifications.md. Toute autre
 * permission fait échouer le paquet : l'ajouter exige d'abord sa justification.
 */
export const ALLOWED_PERMISSIONS = ["storage", "activeTab", "alarms", "scripting"];

/** Domaines où le script de contenu peut s'exécuter (pages Vinted lues à la demande). */
export const ALLOWED_CONTENT_HOSTS = ["https://www.vinted.fr/*", "https://www.vinted.be/*", "https://www.vinted.com/*"];

/** Fichiers jamais publiés (cartes de sources, fichiers cachés, traces locales). */
export function isPackable(relPath) {
  const parts = relPath.split("/");
  if (parts.some((p) => p.startsWith("."))) return false;
  if (/\.map$/.test(relPath)) return false;
  if (/(^|\/)(Thumbs\.db|desktop\.ini)$/i.test(relPath)) return false;
  return true;
}

/** Script de l'association automatique : seulement sur le site Selio (origine fixée au build). */
export const SELIO_SITE_SCRIPT = "selio-site.js";
/** Motif d'une seule origine HTTPS, sans joker d'hôte ni chemin. */
const HTTPS_ORIGIN_PATTERN = /^https:\/\/[a-z0-9.-]+\/\*$/;

/** Origine HTTPS (sans chemin) d'une adresse, ou une erreur claire. */
export function httpsOrigin(raw, name) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} invalide : ${raw}`);
  }
  if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) throw new Error(`${name} doit être une origine HTTPS sans chemin (ex. https://api.exemple.fr), reçu : ${raw}`);
  return url.origin;
}

const uniq = (list) => [...new Set(list)];

/**
 * Manifeste construit (dist/), à partir du manifeste de base (développement : localhost) et de la configuration
 * du build, connue d'avance :
 * - `apiBaseUrl` (VITE_DEFAULT_API_BASE_URL) en HTTPS → son origine dans `host_permissions` : l'extension joint
 *   l'API de Selio sans demander d'autorisation au moment de l'association automatique (aucun clic de plus) ;
 * - `siteUrl` (VITE_SELIO_SITE_URL) en HTTPS → son origine ajoutée aux pages du script `selio-site.js`.
 * Une adresse http:// ou vide ne change rien (le manifeste de base garde localhost pour le développement).
 */
export function buildManifest(base, { apiBaseUrl = "", siteUrl = "" } = {}) {
  const out = structuredClone(base);
  if (/^https:\/\//.test(apiBaseUrl)) out.host_permissions = uniq([...(out.host_permissions ?? []), `${new URL(apiBaseUrl).origin}/*`]);
  if (/^https:\/\//.test(siteUrl)) {
    const origin = `${new URL(siteUrl).origin}/*`;
    out.content_scripts = (out.content_scripts ?? []).map((cs) => ((cs.js ?? []).includes(SELIO_SITE_SCRIPT) ? { ...cs, matches: uniq([...(cs.matches ?? []), origin]) } : cs));
  }
  return out;
}

/**
 * Manifeste de publication, dérivé de celui de dist/ :
 * - les origines http:// de développement (127.0.0.1, localhost) sont retirées partout (accès, script du site) :
 *   la version publiée ne parle qu'en HTTPS ;
 * - avec `apiOrigin` (https://api.exemple.fr) : accès déclaré à cette seule origine (`host_permissions`) et
 *   autorisation facultative restreinte à elle au lieu de « https://* » ;
 * - avec `siteOrigin` : script d'association automatique sur cette seule origine (en plus de celle du build) ;
 * - un script sans aucune page (pas d'origine du site connue) est retiré.
 */
/** Hôtes Vinted déclarés : commandes (api.vinted.*) et fichiers des bordereaux à imprimer. */
export const VINTED_HOSTS = ["https://api.vinted.fr/*", "https://api.vinted.be/*", "https://api.vinted.com/*", "https://svc-shipping-labels.s3.eu-central-1.amazonaws.com/*", "https://*.backblazeb2.com/*", "https://*.vinted.net/*"];

export function storeManifest(manifest, { apiOrigin = "", siteOrigin = "", allowLocalApi = false } = {}) {
  const out = structuredClone(manifest);
  const keep = (o) => allowLocalApi || !o.startsWith("http://");
  let optional = (Array.isArray(out.optional_host_permissions) ? out.optional_host_permissions : []).filter(keep);
  let hosts = (Array.isArray(out.host_permissions) ? out.host_permissions : []).filter(keep);
  if (apiOrigin) {
    const origin = httpsOrigin(apiOrigin, "EXTENSION_API_ORIGIN");
    optional = [`${origin}/*`];
    hosts = uniq([...hosts, `${origin}/*`]);
  }
  const site = siteOrigin ? `${httpsOrigin(siteOrigin, "EXTENSION_SITE_ORIGIN")}/*` : "";
  out.content_scripts = (out.content_scripts ?? [])
    .map((cs) => ((cs.js ?? []).includes(SELIO_SITE_SCRIPT) ? { ...cs, matches: uniq([...(cs.matches ?? []).filter(keep), ...(site ? [site] : [])]) } : cs))
    .filter((cs) => (cs.matches ?? []).length > 0);
  out.optional_host_permissions = optional;
  out.host_permissions = hosts;
  return out;
}

/**
 * Chrome refuse de charger un script de contenu qui contient un « non-caractère » Unicode (U+FFFE, U+FFFF,
 * U+FDD0–U+FDEF…) : « Could not load file 'content.js' for content script. It isn't UTF-8 encoded. », et
 * l'extension entière ne se charge pas. Le minificateur écrit tel quel le `￿` d'une expression régulière
 * (lecteur HTML des adaptateurs) : on le réécrit en séquence d'échappement, ce qui ne change pas le code.
 */
const NONCHARACTER = /[﷐-﷯￾￿]|[\uD83F\uD87F\uD8BF\uD8FF\uD93F\uD97F\uD9BF\uD9FF\uDA3F\uDA7F\uDABF\uDAFF\uDB3F\uDB7F\uDBBF\uDBFF][\uDFFE\uDFFF]/g;
export function escapeNoncharacters(code) {
  return code.replace(NONCHARACTER, (ch) => [...ch].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`).join(""));
}
export function hasNoncharacters(code) {
  NONCHARACTER.lastIndex = 0;
  const found = NONCHARACTER.test(code);
  NONCHARACTER.lastIndex = 0;
  return found;
}

/**
 * Fichier LISEZ-MOI.txt à la racine du zip servi par le site : après « Extraire tout » (Windows) ou le
 * double-clic (Mac), il dit quel dossier choisir dans « Charger l'extension non empaquetée ».
 */
export function installReadme(version) {
  return [
    `Selio — extension pour Chrome, Edge et Brave (version ${version})`,
    "",
    "Choisissez le dossier qui contient manifest.json.",
    "",
    "1. Décompressez selio-extension.zip :",
    "   - Windows : clic droit sur le fichier > « Extraire tout... » > « Extraire ». Windows propose un dossier",
    "     « selio-extension » ; ouvrez-le : manifest.json doit être visible directement dedans. S'il ne contient",
    "     qu'un seul dossier « selio-extension », c'est CE dossier intérieur qu'il faut choisir.",
    "   - Mac : double-cliquez sur le fichier ; le dossier « selio-extension » apparaît à côté (Téléchargements).",
    "     Safari peut l'avoir déjà décompressé : utilisez alors directement ce dossier.",
    "2. Rangez ce dossier à un endroit stable (par exemple Documents) : le navigateur le relit à chaque démarrage.",
    "3. Ouvrez chrome://extensions (ou edge://extensions, brave://extensions) dans la barre d'adresse.",
    "4. Activez le « Mode développeur », puis cliquez « Charger l'extension non empaquetée ».",
    "5. Sélectionnez le dossier qui contient manifest.json (pas le fichier .zip, pas un fichier) :",
    "",
    "   selio-extension/          <- choisissez ce dossier",
    "     manifest.json",
    "     LISEZ-MOI.txt",
    "     background.js",
    "     content.js",
    "     icons/",
    "",
    "6. Ouvrez Selio dans ce navigateur, connecté à votre compte : l'extension se relie toute seule, sans jeton.",
    "",
    "Selio ne demande jamais votre mot de passe Vinted. Selio est indépendant de Vinted.",
    "",
  ].join("\r\n");
}

/** Contrôles avant publication : erreurs bloquantes et avertissements. */
export function validateManifest(m) {
  const errors = [];
  const warnings = [];
  if (m.manifest_version !== 3) errors.push("manifest_version doit valoir 3.");
  if (typeof m.name !== "string" || !m.name.trim()) errors.push("Nom manquant.");
  else if (m.name.length > CWS_LIMITS.nameMax) errors.push(`Nom trop long (${m.name.length} > ${CWS_LIMITS.nameMax}).`);
  if (m.short_name && m.short_name.length > CWS_LIMITS.shortNameMax) errors.push(`short_name trop long (${m.short_name.length} > ${CWS_LIMITS.shortNameMax}).`);
  if (typeof m.description !== "string" || !m.description.trim()) errors.push("Description manquante.");
  else if ([...m.description].length > CWS_LIMITS.descriptionMax) errors.push(`Description trop longue (${[...m.description].length} > ${CWS_LIMITS.descriptionMax}).`);
  if (typeof m.version !== "string" || !/^\d{1,5}(\.\d{1,5}){0,3}$/.test(m.version)) errors.push(`Version invalide pour le Chrome Web Store : ${m.version} (1 à 4 nombres séparés par des points).`);
  if (!m.icons || !m.icons["128"]) errors.push("Icône 128 × 128 manquante (icons.128).");
  for (const p of m.permissions ?? []) {
    if (!ALLOWED_PERMISSIONS.includes(p)) errors.push(`Permission non justifiée : ${p} (ajoutez-la à store/justifications.md et à ALLOWED_PERMISSIONS, ou retirez-la).`);
  }
  // Accès permanent : l'origine de l'API Selio fixée au build (une ou deux origines HTTPS précises), plus la passerelle
  // des commandes de Vinted et les hébergeurs des bordereaux (liste fixe, justifiée dans store/justifications.md).
  const hosts = (m.host_permissions ?? []).filter((h) => !VINTED_HOSTS.includes(h));
  for (const h of hosts) {
    if (h.startsWith("http://")) errors.push(`Origine non chiffrée dans la version publiée : ${h}.`);
    else if (!HTTPS_ORIGIN_PATTERN.test(h)) errors.push(`host_permissions limité à l'origine de l'API Selio (une origine HTTPS précise) : ${h}.`);
  }
  if (hosts.length > 2) errors.push(`host_permissions : trop d'origines (${hosts.length}), seule l'API Selio est attendue.`);
  for (const cs of m.content_scripts ?? []) {
    const js = cs.js ?? [];
    if (js.includes(SELIO_SITE_SCRIPT)) {
      if (js.length !== 1) errors.push(`Le script du site Selio doit être seul dans son entrée : ${js.join(", ")}.`);
      for (const match of cs.matches ?? []) {
        if (match.startsWith("http://")) errors.push(`Origine non chiffrée dans la version publiée : ${match}.`);
        else if (!HTTPS_ORIGIN_PATTERN.test(match)) errors.push(`Script du site Selio hors d'une origine HTTPS précise : ${match}.`);
      }
    } else {
      for (const match of cs.matches ?? []) if (!ALLOWED_CONTENT_HOSTS.includes(match)) errors.push(`Script de contenu hors des pages Vinted prises en charge : ${match}.`);
    }
    if (cs.all_frames) errors.push("Le script de contenu ne doit pas s'exécuter dans tous les cadres (all_frames).");
  }
  if (!(m.content_scripts ?? []).some((cs) => (cs.js ?? []).includes(SELIO_SITE_SCRIPT))) warnings.push("Aucune origine du site Selio (EXTENSION_SITE_ORIGIN) : l'association automatique est absente, seule l'association par jeton reste possible.");
  const optional = m.optional_host_permissions ?? [];
  for (const o of optional) {
    if (o.startsWith("http://")) errors.push(`Origine non chiffrée dans la version publiée : ${o}.`);
    if (o === "<all_urls>" || o === "*://*/*") errors.push(`Autorisation facultative trop large : ${o}.`);
  }
  if (optional.includes("https://*/*")) warnings.push("Autorisation facultative « https://*/* » (l'origine de l'API est choisie par l'utilisateur) : examen approfondi probable. Fixez EXTENSION_API_ORIGIN dès que l'adresse de production est connue.");
  const csp = m.content_security_policy?.extension_pages ?? "";
  if (!csp) errors.push("Politique de sécurité du contenu (content_security_policy.extension_pages) manquante.");
  if (/unsafe-eval|unsafe-inline|https?:\/\//.test(csp)) errors.push(`Politique de sécurité trop permissive (code distant ou évalué) : ${csp}.`);
  if (m.externally_connectable) errors.push("externally_connectable non prévu : aucune page web ne doit parler à l'extension.");
  if (m.web_accessible_resources?.length) warnings.push("web_accessible_resources déclarées : à justifier dans la fiche.");
  return { errors, warnings };
}

/** Contrôle du code construit : aucun script distant, adresse d'API par défaut signalée. */
export function inspectBundle(files) {
  const errors = [];
  const warnings = [];
  for (const [name, text] of files) {
    if (/\.html$/.test(name) && /<script[^>]+src=["']https?:/i.test(text)) errors.push(`${name} charge un script distant.`);
    if (/\.js$/.test(name) && /importScripts\(\s*["']https?:/.test(text)) errors.push(`${name} importe un script distant.`);
    if (/\.js$/.test(name) && hasNoncharacters(text)) errors.push(`${name} contient un non-caractère Unicode : Chrome refuserait de charger l'extension (« It isn't UTF-8 encoded »).`);
    if (/\.js$/.test(name) && /http:\/\/127\.0\.0\.1:8787/.test(text)) warnings.push(`${name} propose http://127.0.0.1:8787 comme adresse d'API par défaut : construisez avec VITE_DEFAULT_API_BASE_URL=https://api.<domaine> pour la version publiée.`);
  }
  return { errors, warnings };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Date DOS fixe (1er janvier 2026) : la même entrée donne toujours la même archive. */
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

/**
 * Archive ZIP (méthode « deflate », sans dépendance), entrées triées par nom.
 * @param {{ name: string, data: Buffer }[]} entries
 */
export function createZip(entries) {
  const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of sorted) {
    if (e.name.startsWith("/") || e.name.includes("..") || e.name.includes("\\")) throw new Error(`Nom d'entrée refusé : ${e.name}`);
    const name = Buffer.from(e.name, "utf8");
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data);
    const compressed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // noms en UTF-8
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(sorted.length, 8);
  end.writeUInt16LE(sorted.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
