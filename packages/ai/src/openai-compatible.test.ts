import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { loadAIConfig } from "./config";
import { createProvider } from "./factory";
import { OpenAICompatibleProvider, providerLabel } from "./providers/openai-compatible";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const base = { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", apiKey: "cle-test", model: "gemini-flash-latest", timeoutMs: 2000, maxOutputTokens: 500 };

describe("IA en ligne au format OpenAI (Gemini, Groq, OpenRouter…)", () => {
  it("texte : consigne système, clé dans l'en-tête, réponse et compteurs", async () => {
    const seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), headers: init!.headers as Record<string, string>, body: JSON.parse(String(init!.body)) });
      return json({ model: "gemini-flash-latest", choices: [{ message: { content: " Bonjour ! " } }], usage: { prompt_tokens: 12, completion_tokens: 3 } });
    }) as unknown as typeof fetch;
    const p = new OpenAICompatibleProvider({ ...base, fetchImpl });
    const r = await p.generate({ system: "Sois bref", prompt: "Salut" });
    expect(r).toMatchObject({ text: "Bonjour !", usage: { promptTokens: 12, outputTokens: 3 }, provider: "gemini" });
    expect(seen[0]!.url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    expect(seen[0]!.headers.authorization).toBe("Bearer cle-test");
    expect(seen[0]!.body.messages).toEqual([{ role: "system", content: "Sois bref" }, { role: "user", content: "Salut" }]);
  });

  it("JSON avec photos : modèle de vision, images en data URL, sortie validée par le schéma", async () => {
    let body: Record<string, unknown> = {};
    const fetchImpl = (async (_u: string | URL | Request, init?: RequestInit) => {
      body = JSON.parse(String(init!.body));
      return json({ choices: [{ message: { content: '{"titre":"Jean Levi\'s"}' } }] });
    }) as unknown as typeof fetch;
    const p = new OpenAICompatibleProvider({ ...base, visionModel: "gemini-flash-lite-latest", fetchImpl });
    const r = await p.generateStructured({ system: "", prompt: "Décris", images: ["QUJD"], schema: z.object({ titre: z.string() }), schemaName: "test" });
    expect(r.data).toEqual({ titre: "Jean Levi's" });
    expect(body.model).toBe("gemini-flash-lite-latest");
    expect(body.response_format).toEqual({ type: "json_object" });
    const content = (body.messages as { content: unknown }[])[0]!.content as { type: string; image_url?: { url: string } }[];
    expect(content[1]).toEqual({ type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJD" } });
  });

  it("quota atteint → rate_limited ; clé refusée → config ; JSON illisible → invalid_output", async () => {
    const at = (status: number, payload: unknown = {}) => new OpenAICompatibleProvider({ ...base, fetchImpl: (async () => json(payload, status)) as unknown as typeof fetch });
    await expect(at(429).generate({ system: "", prompt: "x" })).rejects.toMatchObject({ code: "rate_limited" });
    await expect(at(401).generate({ system: "", prompt: "x" })).rejects.toMatchObject({ code: "config" });
    await expect(at(200, { choices: [{ message: { content: "pas du json" } }] }).generateStructured({ system: "", prompt: "x", schema: z.object({ a: z.string() }), schemaName: "t" })).rejects.toMatchObject({ code: "invalid_output" });
  });

  it("configuration : AI_PROVIDER=openai crée le fournisseur ; noms des fournisseurs", () => {
    const cfg = loadAIConfig({ AI_PROVIDER: "openai", OPENAI_API_KEY: "k" });
    expect(cfg.OPENAI_MODEL).toBe("gemini-flash-latest");
    expect(createProvider(cfg).name).toBe("gemini");
    expect(providerLabel("https://api.groq.com/openai/v1")).toBe("groq");
    expect(providerLabel("https://openrouter.ai/api/v1")).toBe("openrouter");
    expect(() => createProvider(loadAIConfig({ AI_PROVIDER: "openai" }))).toThrow(/OPENAI_API_KEY/);
  });
});
