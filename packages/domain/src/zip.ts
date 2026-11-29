import { inflateSync } from "fflate";

/**
 * Lecture PRUDENTE d'une archive ZIP fournie par un client (donnée non fiable), en mémoire seulement :
 * rien n'est écrit sur le disque, rien n'est exécuté. Le répertoire central est relu ici (nombre d'entrées,
 * noms, tailles, attributs) AVANT toute décompression ; la décompression (méthode « deflate ») passe par
 * `fflate`, dans un tampon borné à la taille annoncée + 1 octet : une entrée qui ment sur sa taille est
 * détectée sans jamais occuper plus de mémoire que prévu.
 *
 * Refus de l'archive entière (`ZipSafetyError`) : ce n'est pas un ZIP (signature), archive trop lourde,
 * trop d'entrées, ZIP64 ou multi-volumes, archive piégée (taux de compression anormal, taille réelle
 * différente de la taille annoncée, total décompressé au-delà du budget).
 * Entrées écartées sans lire leur contenu : chemins avec « .. », chemins absolus (/, \, C:), liens
 * symboliques, fichiers chiffrés, noms trop longs ou trop profonds.
 */

export interface ZipLimits {
  maxArchiveBytes: number;
  maxEntries: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  /** Taux maximal taille décompressée / compressée, appliqué au-delà de `ratioFloorBytes`. */
  maxRatio: number;
  ratioFloorBytes?: number;
}

export type ZipSafetyCode = "not_zip" | "too_large" | "too_many_entries" | "unsupported" | "bomb" | "corrupt";

export class ZipSafetyError extends Error {
  constructor(readonly code: ZipSafetyCode, message: string) {
    super(message);
    this.name = "ZipSafetyError";
  }
}

/** Erreur sur une seule entrée (illisible, endommagée, trop grosse) : l'archive reste lisible. */
export class ZipEntryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipEntryError";
  }
}

export interface ZipEntry {
  path: string;
  size: number;
  compressedSize: number;
  method: number;
  crc32: number;
  localOffset: number;
}

export interface ZipListing {
  entries: ZipEntry[];
  /** Entrées écartées sans lecture, avec la raison. */
  skipped: { path: string; reason: string }[];
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const MAX_NAME_LENGTH = 255;
const MAX_DEPTH = 10;

const u16 = (b: Uint8Array, o: number) => (o + 2 <= b.length ? b[o]! | (b[o + 1]! << 8) : -1);
const u32 = (b: Uint8Array, o: number) => (o + 4 <= b.length ? (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0 : -1);

let CRC_TABLE: Uint32Array | null = null;
/** CRC-32 (IEEE) : vérifie que le contenu décompressé est bien celui annoncé. */
export function crc32(data: Uint8Array): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// eslint-disable-next-line no-control-regex
const NAME_CONTROL = /[\u0000-\u001F\u007F]/g;

/** Nom affichable d'une entrée (caractères de contrôle retirés, borné). */
export function displayZipPath(name: string): string {
  return name.replace(NAME_CONTROL, "").replace(/\\/g, "/").slice(0, 200);
}

/** Raison d'écarter un chemin (null : chemin sûr). Le nom n'est jamais utilisé pour écrire un fichier. */
export function unsafeZipPathReason(name: string): string | null {
  if (name.length === 0) return "nom vide";
  if (name.includes("\u0000")) return "nom invalide";
  if (name.length > MAX_NAME_LENGTH) return "nom trop long";
  const n = name.replace(/\\/g, "/");
  if (n.startsWith("/") || /^[a-zA-Z]:/.test(n) || n.startsWith("//")) return "chemin absolu ignoré";
  const parts = n.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.some((p) => p === "..")) return "chemin remontant (« .. ») ignoré";
  if (parts.length > MAX_DEPTH) return "dossier trop profond";
  return null;
}

/** Vrai si les premiers octets sont ceux d'une archive ZIP (entrée locale ou archive vide). */
export function looksLikeZip(buf: Uint8Array): boolean {
  const sig = u32(buf, 0);
  return sig === SIG_LOCAL || sig === SIG_EOCD;
}

function findEocd(buf: Uint8Array): number {
  const min = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= min; i--) if (u32(buf, i) === SIG_EOCD) return i;
  return -1;
}

/**
 * Liste les entrées d'une archive (sans rien décompresser) et écarte les entrées dangereuses.
 * Lance `ZipSafetyError` si l'archive entière doit être refusée.
 */
export function listZipEntries(buf: Uint8Array, limits: ZipLimits): ZipListing {
  if (buf.length > limits.maxArchiveBytes) throw new ZipSafetyError("too_large", `Archive trop lourde (${Math.round(limits.maxArchiveBytes / 1024 / 1024)} Mo au plus).`);
  if (buf.length < 22 || !looksLikeZip(buf)) throw new ZipSafetyError("not_zip", "Ce fichier n'est pas une archive ZIP.");
  const eocd = findEocd(buf);
  if (eocd < 0) throw new ZipSafetyError("not_zip", "Ce fichier n'est pas une archive ZIP complète.");
  const disk = u16(buf, eocd + 4);
  const cdDisk = u16(buf, eocd + 6);
  const onDisk = u16(buf, eocd + 8);
  const total = u16(buf, eocd + 10);
  const cdSize = u32(buf, eocd + 12);
  const cdOffset = u32(buf, eocd + 16);
  if (disk !== 0 || cdDisk !== 0 || onDisk !== total) throw new ZipSafetyError("unsupported", "Archive en plusieurs volumes : non prise en charge.");
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new ZipSafetyError("unsupported", "Archive ZIP64 : non prise en charge (archive trop grande).");
  if (total > limits.maxEntries) throw new ZipSafetyError("too_many_entries", `Trop de fichiers dans l'archive (${limits.maxEntries} au plus).`);
  if (cdOffset + cdSize > eocd) throw new ZipSafetyError("corrupt", "Archive endommagée (répertoire central).");

  const decoderUtf8 = new TextDecoder("utf-8");
  const entries: ZipEntry[] = [];
  const skipped: ZipListing["skipped"] = [];
  let p = cdOffset;
  let seen = 0;
  while (p < cdOffset + cdSize) {
    if (u32(buf, p) !== SIG_CENTRAL) throw new ZipSafetyError("corrupt", "Archive endommagée (entrée du répertoire central).");
    // Le nombre annoncé peut mentir : on compte aussi les entrées réellement présentes.
    if (++seen > limits.maxEntries) throw new ZipSafetyError("too_many_entries", `Trop de fichiers dans l'archive (${limits.maxEntries} au plus).`);
    const madeBy = u16(buf, p + 4);
    const flags = u16(buf, p + 8);
    const method = u16(buf, p + 10);
    const crc = u32(buf, p + 16);
    const csize = u32(buf, p + 20);
    const usize = u32(buf, p + 24);
    const nameLen = u16(buf, p + 28);
    const extraLen = u16(buf, p + 30);
    const commentLen = u16(buf, p + 32);
    const extAttrs = u32(buf, p + 38);
    const localOffset = u32(buf, p + 42);
    if (nameLen < 0 || extraLen < 0 || commentLen < 0 || p + 46 + nameLen > buf.length) throw new ZipSafetyError("corrupt", "Archive endommagée (nom d'entrée).");
    const name = decoderUtf8.decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    const path = displayZipPath(name);
    if (name.endsWith("/") || name.endsWith("\\")) continue; // dossier
    if (csize === 0xffffffff || usize === 0xffffffff || localOffset === 0xffffffff) throw new ZipSafetyError("unsupported", "Archive ZIP64 : non prise en charge (archive trop grande).");
    const unsafe = unsafeZipPathReason(name);
    if (unsafe) {
      skipped.push({ path, reason: unsafe });
      continue;
    }
    // Lien symbolique (attributs Unix S_IFLNK) : jamais suivi, jamais lu.
    if (madeBy >> 8 === 3 && ((extAttrs >>> 16) & 0o170000) === 0o120000) {
      skipped.push({ path, reason: "lien symbolique ignoré" });
      continue;
    }
    if (flags & 0x1) {
      skipped.push({ path, reason: "fichier chiffré ignoré" });
      continue;
    }
    entries.push({ path, size: usize, compressedSize: csize, method, crc32: crc, localOffset });
  }
  return { entries, skipped };
}

/**
 * Décompresse une entrée dans les limites (taille par fichier, budget total partagé, taux de compression).
 * `budget.remaining` est décrémenté. `ZipSafetyError` : archive piégée, tout est refusé ; `ZipEntryError` :
 * cette entrée seulement est illisible.
 */
export function extractZipEntry(buf: Uint8Array, entry: ZipEntry, limits: ZipLimits, budget: { remaining: number }): Uint8Array {
  // Taux de compression d'abord : une bombe est refusée entière, même si elle dépasse aussi la taille par fichier.
  const floor = limits.ratioFloorBytes ?? 64 * 1024;
  if (entry.size > floor && entry.size / Math.max(1, entry.compressedSize) > limits.maxRatio) {
    throw new ZipSafetyError("bomb", "Archive refusée : taux de compression anormal (archive piégée possible).");
  }
  if (entry.size > limits.maxFileBytes) throw new ZipEntryError(`fichier trop lourd (${Math.round(limits.maxFileBytes / 1000)} Ko au plus)`);
  if (entry.size > budget.remaining) throw new ZipSafetyError("bomb", `Archive refusée : contenu décompressé trop volumineux (${Math.round(limits.maxTotalBytes / 1024 / 1024)} Mo au plus).`);
  if (u32(buf, entry.localOffset) !== SIG_LOCAL) throw new ZipEntryError("entrée endommagée");
  const nameLen = u16(buf, entry.localOffset + 26);
  const extraLen = u16(buf, entry.localOffset + 28);
  const start = entry.localOffset + 30 + nameLen + extraLen;
  const end = start + entry.compressedSize;
  if (nameLen < 0 || extraLen < 0 || end > buf.length) throw new ZipEntryError("entrée tronquée");
  const raw = buf.subarray(start, end);
  let out: Uint8Array;
  if (entry.method === 0) {
    if (entry.compressedSize !== entry.size) throw new ZipSafetyError("bomb", "Archive refusée : taille annoncée fausse.");
    out = raw.slice();
  } else if (entry.method === 8) {
    try {
      // Tampon borné : un contenu plus long que la taille annoncée est tronqué à size + 1, puis refusé.
      out = inflateSync(raw, { out: new Uint8Array(entry.size + 1) });
    } catch {
      throw new ZipEntryError("contenu illisible");
    }
    if (out.length !== entry.size) throw new ZipSafetyError("bomb", "Archive refusée : taille annoncée fausse (archive piégée possible).");
  } else {
    throw new ZipEntryError("méthode de compression non prise en charge");
  }
  if (crc32(out) !== entry.crc32) throw new ZipEntryError("fichier endommagé (contrôle CRC)");
  budget.remaining -= out.length;
  return out;
}
