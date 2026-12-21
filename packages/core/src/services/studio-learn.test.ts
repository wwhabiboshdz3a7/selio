import { describe, expect, it } from "vitest";
import { isVintedImage, learnFromItems } from "./studio-learn";

const img = (n: number) => `https://images1.vinted.net/t/photo-${n}.jpg`;
const item = (title: string, n: number) => ({ title, category: "men", photos: [{ url: img(n) }] });
const okImage = (async () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } })) as unknown as typeof fetch;

describe("Apprendre de mon dressing (couvertures du vendeur)", () => {
  it("par type : la vue et le style les plus fréquents deviennent la règle, avec les couvertures en exemple", async () => {
    let i = 0;
    const plan = [{ role: "front", style: "folded" }, { role: "front", style: "folded" }, { role: "back", style: "flat" }] as const;
    const classify = async () => plan[i++ % plan.length]!;
    const r = await learnFromItems([item("Jean Levi's 501", 1), item("Jean Diesel", 2), item("Jean Lee", 3), item("Pull unique", 4)], classify, okImage);
    expect(r.rules).toEqual([expect.objectContaining({ type: "jean", coverRole: "front", coverStyle: "folded", examples: [img(1), img(2), img(3)], agreeing: 2 })]);
    expect(r.analyzed).toBe(3);
    // Le pull seul (moins de 2 annonces) n'est pas étudié.
    expect(r.skipped).toBe(1);
  });

  it("ne télécharge que les photos de Vinted ; une photo illisible est passée", async () => {
    expect(isVintedImage("https://images1.vinted.net/t/a.jpg")).toBe(true);
    expect(isVintedImage("http://images1.vinted.net/t/a.jpg")).toBe(false);
    expect(isVintedImage("https://exemple.com/a.jpg")).toBe(false);
    const broken = (async () => new Response("non", { status: 404 })) as unknown as typeof fetch;
    const r = await learnFromItems([item("Jean A", 1), item("Jean B", 2), { title: "Jean C", category: "men", photos: [{ url: "https://exemple.com/x.jpg" }] }], async () => ({ role: "front", style: "any" }), broken);
    expect(r.rules).toEqual([]);
    expect(r.skipped).toBe(1);
  });
});
