import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { isSupportedUrl, toBackground, toContent } from "../src/shared/messages";

describe("extension — contrat de messages et manifeste", () => {
  it("valide les messages et rejette les inconnus", () => {
    expect(toBackground.safeParse({ type: "status" }).success).toBe(true);
    expect(toBackground.safeParse({ type: "capture", item: { externalRef: "1", url: "https://www.vinted.fr/items/1", title: "x", brand: null, size: null, condition: null, priceCents: 100, description: "", photoUrls: [], sellerHandle: null }, adapterVersion: "v1", purchasePriceCents: null }).success).toBe(true);
    expect(toBackground.safeParse({ type: "capture", item: { title: "x" } }).success).toBe(false);
    expect(toBackground.safeParse({ type: "evil" }).success).toBe(false);
    expect(toBackground.safeParse({ type: "pair", apiBaseUrl: "javascript:alert(1)", token: "x".repeat(30) }).success).toBe(false);
    expect(toContent.safeParse({ type: "runDiagnostic" }).success).toBe(true);
  });
  it("ne reconnaît que les hôtes pris en charge", () => {
    expect(isSupportedUrl("https://www.vinted.fr/items/1")).toBe(true);
    expect(isSupportedUrl("https://vinted.fr.evil.example/items/1")).toBe(false);
    expect(isSupportedUrl(undefined)).toBe(false);
  });
  it("déclare des permissions minimales", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
    expect(manifest.manifest_version).toBe(3);
    // « alarms » : réveils de l'automatisation complète (D64), désactivée par défaut ; aucun processus permanent.
    expect(manifest.permissions).toEqual(["storage", "activeTab", "alarms", "scripting"]);
    // Développement seulement (retirées de la version publiée) : API locale.
    // + passerelle des commandes de Vinted et hébergeurs des bordereaux (lecture des PDF à imprimer, comme Bleam).
    expect(manifest.host_permissions).toEqual(["http://127.0.0.1/*", "http://localhost/*", "https://api.vinted.fr/*", "https://api.vinted.be/*", "https://api.vinted.com/*", "https://svc-shipping-labels.s3.eu-central-1.amazonaws.com/*", "https://*.backblazeb2.com/*", "https://*.vinted.net/*"]);
    // Script du site Selio : jamais sur Vinted, jamais avec le script Vinted.
    expect(manifest.content_scripts[1]).toMatchObject({ js: ["selio-site.js"], all_frames: false });
    expect(manifest.content_scripts[0].matches.every((m: string) => m.startsWith("https://www.vinted."))).toBe(true);
    expect(manifest.permissions).not.toContain("cookies");
    expect(manifest.permissions).not.toContain("tabs");
    expect(manifest.permissions).not.toContain("webRequest");
  });
});
