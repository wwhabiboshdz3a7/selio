import { z } from "zod";
import { describe, expect, it } from "vitest";
import { createProvider, RelayVisionProvider, VisionSplitProvider } from "./factory";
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

  it("continuité : quota atteint sur le 1er modèle → 2e modèle Gemini ; les deux épuisés → un second tour, puis modèle local", async () => {
    const models: string[] = [];
    let exhausted = new Set<string>(["gemini-flash-latest"]);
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
    expect((await p.generate(photo)).text).toBe("gemini-flash-lite-latest");
    // Le 1er modèle est mis de côté une minute : pas de nouvel appel refusé à chaque photo.
    expect((await p.generate(photo)).text).toBe("gemini-flash-lite-latest");
    exhausted = new Set(["gemini-flash-latest", "gemini-flash-lite-latest"]);
    const p2 = createProvider(loadAIConfig(env), { fetchImpl });
    expect((await p2.generate(photo)).text).toBe("local");
    expect(models).toEqual(["gemini-flash-latest", "gemini-flash-lite-latest", "gemini-flash-lite-latest", ...["gemini-flash-latest", "gemini-flash-lite-latest"], ...["gemini-flash-latest", "gemini-flash-lite-latest"], "local"]);
  });

  it("essai du relais : le premier modèle est sauté sans être appelé, le modèle de secours répond", async () => {
    const models: string[] = [];
    const fetchImpl = (async (_url: string, init: { body?: string }) => {
      const model = JSON.parse(init.body ?? "{}").model as string;
      models.push(model);
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const r = await createProvider(loadAIConfig({ ...env, AI_VISION_TEST_RELAY: "true" }), { fetchImpl }).generate({ system: "s", prompt: "p", images: ["aGVsbG8="] });
    expect(r.model).toBe("gemini-flash-lite-latest");
    expect(models).toEqual(["gemini-flash-lite-latest"]);
  });

  it("clé refusée ou réponse coupée : la photo va au modèle suivant, Studio ne s'arrête pas", async () => {
    for (const bad of [() => new Response("non", { status: 403 }), () => new Response(JSON.stringify({ choices: [{ message: { content: "" } }] }), { status: 200, headers: { "content-type": "application/json" } })]) {
      const sent: { model: string; max_tokens: number; reasoning_effort?: string }[] = [];
      const fetchImpl = (async (_url: string, init: { body?: string }) => {
        const b = JSON.parse(init.body ?? "{}");
        sent.push(b);
        return b.model === "gemini-flash-latest" ? bad() : new Response(JSON.stringify({ choices: [{ message: { content: '{"a":1}' } }] }), { status: 200, headers: { "content-type": "application/json" } });
      }) as unknown as typeof fetch;
      const r = await createProvider(loadAIConfig(env), { fetchImpl }).generateStructured({ system: "s", prompt: "p", images: ["aGVsbG8="], schema: z.object({ a: z.number() }), schemaName: "x", maxOutputTokens: 550 } as never);
      expect(r.data).toEqual({ a: 1 });
      // Place laissée à la réflexion de Gemini, en plus de la réponse.
      expect(sent[0]).toMatchObject({ max_tokens: 3550, reasoning_effort: "low" });
    }
  });

  it("modèle retiré par Google (404) : le modèle suivant prend le relais au lieu d'échouer", async () => {
    const models: string[] = [];
    const fetchImpl = (async (_url: string, init: { body?: string }) => {
      const model = JSON.parse(init.body ?? "{}").model as string;
      models.push(model);
      if (model === "gemini-flash-latest") return new Response("not found", { status: 404 });
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const r = await createProvider(loadAIConfig(env), { fetchImpl }).generate({ system: "s", prompt: "p", images: ["aGVsbG8="] });
    expect(r.model).toBe("gemini-flash-lite-latest");
    expect(models).toEqual(["gemini-flash-latest", "gemini-flash-lite-latest"]);
  });

  it("sans clé, ou sans le réglage, rien ne change : tout reste sur Ollama", () => {
    expect(createProvider(loadAIConfig({ ...env, OPENAI_API_KEY: "" }))).not.toBeInstanceOf(VisionSplitProvider);
    expect(createProvider(loadAIConfig({ ...env, AI_VISION_PROVIDER: "same" }))).not.toBeInstanceOf(VisionSplitProvider);
  });

  it("relais par Netlify : un ticket neuf par photo, envoyé comme clé ; le texte reste local ; sans ticket possible → local", async () => {
    const seen: string[] = [];
    const fetchImpl = (async (url: string, init: { headers?: Record<string, string> }) => {
      if (url.includes("o:11434")) {
        seen.push("local");
        return new Response(JSON.stringify({ response: "local", message: { content: "local" }, done: true, prompt_eval_count: 1, eval_count: 1 }), { status: 200, headers: { "content-type": "application/json" } });
      }
      seen.push(`${url} ${init.headers?.authorization}`);
      return new Response(JSON.stringify({ choices: [{ message: { content: "relais" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    let n = 0;
    const cfg = loadAIConfig({ AI_PROVIDER: "ollama", OLLAMA_BASE_URL: "http://o:11434", AI_VISION_PROVIDER: "relay" });
    const p = createProvider(cfg, { fetchImpl, issueRelayTicket: async () => `ticket-${++n}-xxxxxxxxxxxxxxxxxxxx` });
    expect(p).toBeInstanceOf(VisionSplitProvider);
    const photo = { system: "s", prompt: "p", images: ["aGVsbG8="] };
    expect((await p.generate(photo)).text).toBe("relais");
    expect((await p.generate(photo)).text).toBe("relais");
    expect((await p.generate({ system: "s", prompt: "texte" })).text).toBe("local");
    expect(seen).toEqual([
      "https://seliovprod.netlify.app/fn/vision/chat/completions Bearer ticket-1-xxxxxxxxxxxxxxxxxxxx",
      "https://seliovprod.netlify.app/fn/vision/chat/completions Bearer ticket-2-xxxxxxxxxxxxxxxxxxxx",
      "local",
    ]);
    const broken = createProvider(cfg, { fetchImpl, issueRelayTicket: async () => { throw new Error("redis"); } });
    expect((await broken.generate(photo)).text).toBe("local");
    // Sans moyen de créer des tickets (aucun Redis), rien ne change : tout reste local.
    expect(createProvider(cfg, { fetchImpl })).not.toBeInstanceOf(VisionSplitProvider);
    expect(new RelayVisionProvider({ url: "https://x/fn/vision", model: "gemini-flash-latest", issueTicket: async () => "t", timeoutMs: 1000, maxOutputTokens: 10 }).canSeeImages).toBe(true);
  });
});
