import { describe, expect, it } from "vitest";
import { createProvider, VisionSplitProvider } from "./factory";
import { loadAIConfig } from "./config";

describe("photos en ligne, texte sur la machine (AI_VISION_PROVIDER=openai)", () => {
  const env = { AI_PROVIDER: "ollama", OLLAMA_BASE_URL: "http://o:11434", AI_VISION_PROVIDER: "openai", OPENAI_API_KEY: "cle-de-test" };

  it("une requête avec photo part à l'IA en ligne, une requête de texte reste sur Ollama", async () => {
    const hosts: string[] = [];
    const fetchImpl = (async (url: string) => {
      hosts.push(new URL(url).host);
      const online = !url.includes("o:11434");
      const body = online ? { choices: [{ message: { content: "en ligne" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } } : { response: "local", message: { content: "local" }, done: true, prompt_eval_count: 1, eval_count: 1 };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const p = createProvider(loadAIConfig(env), { fetchImpl });
    expect(p).toBeInstanceOf(VisionSplitProvider);
    expect(p.canSeeImages).toBe(true);
    expect((await p.generate({ system: "s", prompt: "décris", images: ["aGVsbG8="] })).text).toBe("en ligne");
    expect((await p.generate({ system: "s", prompt: "bonjour" })).text).toBe("local");
    expect(hosts).toEqual(["generativelanguage.googleapis.com", "o:11434"]);
  });

  it("continuité : quota atteint sur le 1er modèle → 2e modèle Gemini ; les deux épuisés → modèle local", async () => {
    const models: string[] = [];
    let exhausted = new Set<string>(["gemini-2.5-flash"]);
    const fetchImpl = (async (url: string, init: { body?: string }) => {
      if (url.includes("o:11434")) {
        models.push("local");
        return new Response(JSON.stringify({ response: "local", message: { content: "local" }, done: true, prompt_eval_count: 1, eval_count: 1 }), { status: 200, headers: { "content-type": "application/json" } });
      }
      const model = JSON.parse(init.body ?? "{}").model as string;
      models.push(model);
      if (exhausted.has(model)) return new Response("quota", { status: 429 });
      return new Response(JSON.stringify({ choices: [{ message: { content: model } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const p = createProvider(loadAIConfig(env), { fetchImpl });
    const photo = { system: "s", prompt: "décris", images: ["aGVsbG8="] };
    expect((await p.generate(photo)).text).toBe("gemini-2.5-flash-lite");
    // Le 1er modèle est mis de côté une minute : pas de nouvel appel refusé à chaque photo.
    expect((await p.generate(photo)).text).toBe("gemini-2.5-flash-lite");
    exhausted = new Set(["gemini-2.5-flash", "gemini-2.5-flash-lite"]);
    const p2 = createProvider(loadAIConfig(env), { fetchImpl });
    expect((await p2.generate(photo)).text).toBe("local");
    expect(models).toEqual(["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-2.5-flash-lite", "local"]);
  });

  it("essai du relais : le premier modèle est sauté sans être appelé, le modèle de secours répond", async () => {
    const models: string[] = [];
    const fetchImpl = (async (_url: string, init: { body?: string }) => {
      const model = JSON.parse(init.body ?? "{}").model as string;
      models.push(model);
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const r = await createProvider(loadAIConfig({ ...env, AI_VISION_TEST_RELAY: "true" }), { fetchImpl }).generate({ system: "s", prompt: "p", images: ["aGVsbG8="] });
    expect(r.model).toBe("gemini-2.5-flash-lite");
    expect(models).toEqual(["gemini-2.5-flash-lite"]);
  });

  it("sans clé, ou sans le réglage, rien ne change : tout reste sur Ollama", () => {
    expect(createProvider(loadAIConfig({ ...env, OPENAI_API_KEY: "" }))).not.toBeInstanceOf(VisionSplitProvider);
    expect(createProvider(loadAIConfig({ ...env, AI_VISION_PROVIDER: "same" }))).not.toBeInstanceOf(VisionSplitProvider);
  });
});
