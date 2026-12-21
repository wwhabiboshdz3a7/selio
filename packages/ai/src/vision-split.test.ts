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

  it("sans clé, ou sans le réglage, rien ne change : tout reste sur Ollama", () => {
    expect(createProvider(loadAIConfig({ ...env, OPENAI_API_KEY: "" }))).not.toBeInstanceOf(VisionSplitProvider);
    expect(createProvider(loadAIConfig({ ...env, AI_VISION_PROVIDER: "same" }))).not.toBeInstanceOf(VisionSplitProvider);
  });
});
