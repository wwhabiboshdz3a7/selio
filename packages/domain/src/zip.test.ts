import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { analyzeMigrationZip, decodeBase64Archive, MIGRATION_ZIP_LIMITS } from "./migration-zip";
import { ZipSafetyError, crc32, extractZipEntry, listZipEntries, unsafeZipPathReason, type ZipLimits } from "./zip";

/**
 * Lecture prudente des archives ZIP (migration depuis un autre outil). Toutes les archives sont fabriquées
 * ici, en mémoire (aucun fichier binaire dans le dépôt) : chemins piégés, liens symboliques, bombes,
 * trop d'entrées, faux ZIP, taille annoncée fausse.
 */
const LIMITS: ZipLimits = { maxArchiveBytes: 1_000_000, maxEntries: 20, maxFileBytes: 200_000, maxTotalBytes: 400_000, maxRatio: 100 };
const S_IFLNK = 0o120777;

const errorCode = (fn: () => unknown): string | null => {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof ZipSafetyError ? e.code : `autre: ${String(e)}`;
  }
};

describe("Archive ZIP : entrées dangereuses écartées sans être lues", () => {
  it("écarte les chemins remontants, absolus, Windows, et les liens symboliques ; garde les autres", () => {
    const zip = zipSync({
      "export/recherches.csv": strToU8("nom;url\nA;https://www.vinted.fr/catalog?search_text=a"),
      "../../etc/passwd": strToU8("root:x:0:0"),
      "export/../../secret.txt": strToU8("x"),
      "/absolu.txt": strToU8("x"),
      "C:\\Windows\\win.ini": strToU8("x"),
      "export/lien": [strToU8("/etc/shadow"), { os: 3, attrs: S_IFLNK << 16 }],
    });
    const listing = listZipEntries(zip, LIMITS);
    expect(listing.entries.map((e) => e.path)).toEqual(["export/recherches.csv"]);
    const reasons = Object.fromEntries(listing.skipped.map((s) => [s.path, s.reason]));
    expect(reasons["../../etc/passwd"]).toMatch(/remontant/);
    expect(reasons["export/../../secret.txt"]).toMatch(/remontant/);
    expect(reasons["/absolu.txt"]).toMatch(/absolu/);
    expect(reasons["C:/Windows/win.ini"]).toMatch(/absolu/);
    expect(reasons["export/lien"]).toMatch(/symbolique/);
    expect(unsafeZipPathReason("a/./b.csv")).toBeNull();
    expect(unsafeZipPathReason("..")).toMatch(/remontant/);
  });

  it("refuse un faux ZIP (signature), une archive trop lourde, trop d'entrées", () => {
    expect(errorCode(() => listZipEntries(strToU8("MZ\u0090\u0000 exécutable déguisé en .zip ".repeat(4)), LIMITS))).toBe("not_zip");
    expect(errorCode(() => listZipEntries(strToU8("%PDF-1.7 pas un zip du tout, mais assez long"), LIMITS))).toBe("not_zip");
    expect(errorCode(() => listZipEntries(strToU8("PK\u0003\u0004 tronqué"), LIMITS))).toBe("not_zip");
    expect(errorCode(() => listZipEntries(new Uint8Array(LIMITS.maxArchiveBytes + 1), LIMITS))).toBe("too_large");
    const many: Record<string, Uint8Array> = {};
    for (let i = 0; i < 25; i++) many[`f${i}.txt`] = strToU8("x");
    expect(errorCode(() => listZipEntries(zipSync(many), LIMITS))).toBe("too_many_entries");
  });

  it("refuse une bombe (taux de compression anormal) avant de la décompresser", () => {
    const zip = zipSync({ "bombe.json": new Uint8Array(150_000) }, { level: 9 });
    const { entries } = listZipEntries(zip, LIMITS);
    expect(entries[0]!.size / entries[0]!.compressedSize).toBeGreaterThan(100);
    expect(errorCode(() => extractZipEntry(zip, entries[0]!, LIMITS, { remaining: LIMITS.maxTotalBytes }))).toBe("bomb");
    // Plusieurs fichiers raisonnables mais au-delà du budget total : refusé aussi.
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 3; i++) files[`f${i}.txt`] = Uint8Array.from({ length: 150_000 }, (_, j) => (j * 7919 + i) % 251);
    const z2 = zipSync(files, { level: 0 });
    const budget = { remaining: LIMITS.maxTotalBytes };
    const l2 = listZipEntries(z2, LIMITS);
    expect(errorCode(() => l2.entries.forEach((e) => extractZipEntry(z2, e, LIMITS, budget)))).toBe("bomb");
  });

  it("détecte une taille annoncée fausse sans dépasser le tampon prévu", () => {
    const content = strToU8("nom;url\n" + "ligne;https://www.vinted.fr/catalog?search_text=x\n".repeat(200));
    const zip = zipSync({ "faux.csv": content });
    // Répertoire central : taille décompressée annoncée ramenée à 10 octets.
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    let cd = -1;
    for (let i = zip.length - 22; i >= 0; i--) if (view.getUint32(i, true) === 0x02014b50) { cd = i; break; }
    view.setUint32(cd + 24, 10, true);
    const { entries } = listZipEntries(zip, LIMITS);
    expect(entries[0]!.size).toBe(10);
    expect(errorCode(() => extractZipEntry(zip, entries[0]!, LIMITS, { remaining: LIMITS.maxTotalBytes }))).toBe("bomb");
  });

  it("lit une entrée saine et vérifie son CRC", () => {
    const zip = zipSync({ "ok.txt": strToU8("Remise max : 20 %") });
    const { entries } = listZipEntries(zip, LIMITS);
    const out = extractZipEntry(zip, entries[0]!, LIMITS, { remaining: 1000 });
    expect(new TextDecoder().decode(out)).toBe("Remise max : 20 %");
    expect(crc32(strToU8("123456789"))).toBe(0xcbf43926);
  });
});

describe("Archive d'un autre outil : chaque fichier est classé, rien ne plante", () => {
  const fakeParseUrl = (url: string) => (url.startsWith("https://www.vinted.fr/catalog") ? { keywords: [new URL(url).searchParams.get("search_text") ?? ""].filter(Boolean), maxPriceCents: Number(new URL(url).searchParams.get("price_to") ?? 0) * 100 || null, ignored: [] } : null);

  it("reconnaît recherches CSV, filtres JSON, modèles de messages, réglages, images et fichiers inconnus", () => {
    const zip = zipSync({
      "Export VTools/recherches.csv": strToU8("Nom;URL;Taille;Prix max\nLevi's 501;https://www.vinted.fr/catalog?search_text=levis%20501&price_to=25;W32;\nSans critère;;;\n"),
      "Export VTools/filtres.json": strToU8(JSON.stringify([{ name: "Carhartt", brand: "Carhartt", size: ["M", "L"], price_max: 40, active: "oui" }])),
      "Export VTools/messages.json": strToU8(JSON.stringify([{ nom: "Message d'accueil", texte: "Bonjour, merci pour votre intérêt !" }, { nom: "Relance spéciale", texte: "Toujours intéressé ?" }])),
      "Export VTools/reglages.txt": strToU8("Remise max : 20 %\nMarge minimum : 5 €\n"),
      "Export VTools/photos/article1.jpg": new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
      "Export VTools/notes.docx": strToU8("binaire"),
      "Export VTools/divers.txt": strToU8("rien d'utile ici"),
      "__MACOSX/._recherches.csv": strToU8("x"),
      "../evil.csv": strToU8("nom;url\nx;y"),
    });
    const a = analyzeMigrationZip(zip, { parseUrl: fakeParseUrl });
    const kind = Object.fromEntries(a.files.map((f) => [f.path, f]));
    expect(kind["Export VTools/recherches.csv"]).toMatchObject({ kind: "filters", count: 1, detail: "1 ligne(s) en erreur" });
    expect(kind["Export VTools/filtres.json"]).toMatchObject({ kind: "filters", count: 1 });
    expect(kind["Export VTools/messages.json"]).toMatchObject({ kind: "templates", count: 2 });
    expect(kind["Export VTools/reglages.txt"]).toMatchObject({ kind: "settings", count: 2 });
    expect(kind["Export VTools/photos/article1.jpg"]!.kind).toBe("image");
    expect(kind["Export VTools/notes.docx"]!.kind).toBe("unknown");
    expect(kind["Export VTools/divers.txt"]).toMatchObject({ kind: "unknown", detail: expect.stringMatching(/non reconnu/) });
    expect(kind["__MACOSX/._recherches.csv"]!.kind).toBe("ignored");
    expect(kind["../evil.csv"]!.kind).toBe("ignored");
    const levis = a.filterRows.find((r) => r.name === "Levi's 501")!;
    expect(levis.criteria).toMatchObject({ keywords: ["levis 501"], sizes: ["W32"], maxPriceCents: 2500 });
    expect(levis.origin).toBe("Export VTools/recherches.csv");
    expect(a.filterRows.find((r) => r.name === "Carhartt")!.criteria).toMatchObject({ brands: ["Carhartt"], sizes: ["M", "L"], maxPriceCents: 4000 });
    expect(a.settingsCandidates.map((c) => c.sourceLabel)).toEqual(expect.arrayContaining(["Message d'accueil", "Remise max", "Marge minimum"]));
  });

  it("décode le base64 strictement", () => {
    expect(decodeBase64Archive("UEsFBg==")).toEqual(new Uint8Array([0x50, 0x4b, 0x05, 0x06]));
    expect(decodeBase64Archive("pas du base64 !")).toBeNull();
    expect(decodeBase64Archive("QUJD", 2)).toBeNull();
    expect(MIGRATION_ZIP_LIMITS.maxEntries).toBe(500);
  });
});
