import { describe, expect, it } from "vitest";
import { listingGenerationOutput, photoSortOutput } from "@selio/contracts";
import { VisionSplitProvider } from "./factory";
import { AIError, extractJson, type AIProvider } from "./types";

describe("Studio : réponses imparfaites des petits modèles", () => {
  const base = { title: "Jean Levi's 501 bleu", description: "Jean droit Levi's 501, bleu brut, très peu porté.", category: "men", condition: "very_good", confidence: 0.9 };
  it("forme corrigée : libellés français, pourcentage, couleur en trop, matière trop longue, champs « null »", () => {
    const out = listingGenerationOutput.parse([{ ...base, category: "Homme", condition: "Très bon état", confidence: 85, colors: ["bleu", "noir", "gris", "blanc"], material: "coton ".repeat(20), brand: "Levi's", size: "null", hashtags: "#jean, #levis", title: "x".repeat(140) }]);
    expect(out).toMatchObject({ category: "men", condition: "very_good", confidence: 0.85, colors: ["bleu", "noir", "gris"], brand: "Levi's", size: null, hashtags: ["#jean", "#levis"] });
    expect(out.title).toHaveLength(100);
    expect(out.material!.length).toBeLessThanOrEqual(60);
  });
  it("état illisible : jamais présenté comme sûr ; annonce sans titre ni texte : toujours refusée", () => {
    expect(listingGenerationOutput.parse({ ...base, condition: "???" })).toMatchObject({ condition: "good", confidence: 0.4 });
    expect(listingGenerationOutput.safeParse({ ...base, title: undefined }).success).toBe(false);
    expect(listingGenerationOutput.safeParse({ ...base, description: "court" }).success).toBe(false);
    expect(listingGenerationOutput.safeParse("texte").success).toBe(false);
  });
  it("tri des photos rendu en simple liste : toutes les photos sont lues", () => {
    const text = '```json\n[{"index":"0","role":"front","articleGroup":1,"confidence":90},{"index":1,"role":"étiquette","articleGroup":1,"confidence":0.8},{"role":"back"}]\n```';
    const out = photoSortOutput.parse(JSON.parse(extractJson(text)!));
    expect(out.photos.map((p) => [p.index, p.role, p.confidence])).toEqual([[0, "front", 0.9], [1, "other", 0.8]]);
  });
});

describe("Studio : IA en ligne surchargée", () => {
  const provider = (name: string, answers: (string | AIError)[]) => {
    const calls: string[] = [];
    const generate = async () => { calls.push(name); const a = answers.shift() ?? "épuisé"; if (a instanceof AIError) throw a; return { text: a } as never; };
    return { calls, p: { name, model: name, canSeeImages: true, generate, generateStructured: generate, health: async () => ({ ok: true }) } as unknown as AIProvider };
  };
  const busy = () => new AIError("http", "503", true);
  const req = { system: "", prompt: "x", images: ["abc"] } as never;
  it("un second tour en ligne avant le modèle local", async () => {
    const local = provider("local", ["lent"]), a = provider("a", [busy(), "ok"]), b = provider("b", [busy()]);
    expect(await new VisionSplitProvider(local.p, [a.p, b.p], Date.now, { retryMs: 1 }).generate(req)).toEqual({ text: "ok" });
    expect([a.calls.length, b.calls.length, local.calls.length]).toEqual([2, 1, 0]);
  });
  it("clé refusée partout : pas d'attente inutile, modèle local", async () => {
    const bad = () => new AIError("config", "clé refusée", false);
    const local = provider("local", ["lent"]), a = provider("a", [bad()]), b = provider("b", [bad()]);
    expect(await new VisionSplitProvider(local.p, [a.p, b.p], Date.now, { retryMs: 60_000 }).generate(req)).toEqual({ text: "lent" });
    expect(a.calls).toHaveLength(1);
  });
  it("demande abandonnée pendant l'attente : rien de plus n'est lancé", async () => {
    const stop = new AbortController();
    const local = provider("local", ["lent"]), a = provider("a", [busy()]);
    const run = new VisionSplitProvider(local.p, [a.p], Date.now, { retryMs: 5 }).generate(req, { signal: stop.signal });
    stop.abort();
    await expect(run).rejects.toMatchObject({ code: "cancelled" });
    expect(local.calls).toHaveLength(0);
  });
});
