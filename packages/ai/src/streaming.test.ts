import { describe, expect, it } from "vitest";
import { OllamaProvider } from "./providers/ollama";
import { AIService, type AILogger } from "./service";
import { AIError, partialJsonString, type AICallStats } from "./types";

/** Réponse NDJSON d'Ollama (`stream: true`), découpée en paquets réseau arbitraires. */
function ndjson(parts: string[], packets = 7): Response {
  const lines = parts.map((p) => JSON.stringify({ model: "m", response: p, done: false })).join("\n") + "\n" + JSON.stringify({ model: "m", response: "", done: true, prompt_eval_count: 12, eval_count: parts.length, eval_duration: 2_000_000_000, load_duration: 5_000_000, prompt_eval_duration: 100_000_000 }) + "\n";
  const bytes = new TextEncoder().encode(lines);
  const size = Math.ceil(bytes.length / packets);
  return new Response(new ReadableStream({
    start(c) {
      for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size));
      c.close();
    },
  }), { status: 200 });
}

const HELP_JSON = ['{"answer": "Ouvrez ', "Paramètres", ', puis \\"Comptes\\".', '", "sourceIds": ["comptes"], "outOfScope": false}'];

describe("partialJsonString", () => {
  it("lit un champ texte inachevé, échappements compris", () => {
    expect(partialJsonString('{"answer": "Ouvrez Para', "answer")).toBe("Ouvrez Para");
    expect(partialJsonString('{"answer": "a \\"b\\" c\\nd", "x": 1}', "answer")).toBe('a "b" c\nd');
    expect(partialJsonString('{"answer": "caf\\u00e9', "answer")).toBe("café");
    expect(partialJsonString('{"answer": "coupé\\', "answer")).toBe("coupé");
    expect(partialJsonString('{"sourceIds": [', "answer")).toBeNull();
  });
});

describe("Ollama en streaming", () => {
  it("transmet chaque morceau puis renvoie le même résultat qu'un appel classique", async () => {
    const sent: Record<string, unknown>[] = [];
    const provider = new OllamaProvider({
      baseUrl: "http://ollama", model: "texte", chatModel: "leger", timeoutMs: 5000, contextLimit: 8192, maxOutputTokens: 700, keepAlive: "24h", keepAliveByRole: { chat: "48h" },
      fetchImpl: (async (_url: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return ndjson(["Bon", "jour", " !"]); }) as typeof fetch,
    });
    const chunks: string[] = [];
    let stats: AICallStats | null = null;
    const res = await provider.generate({ system: "s", prompt: "p", chat: true, contextLimit: 2048, maxOutputTokens: 200 }, { onToken: (c) => chunks.push(c), onStats: (s) => { stats = s; } });
    expect(chunks).toEqual(["Bon", "jour", " !"]);
    expect(res.text).toBe("Bonjour !");
    expect(res.usage).toEqual({ promptTokens: 12, outputTokens: 3 });
    expect(sent[0]).toMatchObject({ model: "leger", stream: true, keep_alive: "48h", options: { num_ctx: 2048, num_predict: 200 } });
    expect(stats).toMatchObject({ model: "m", streamed: true, outputTokens: 3, tokensPerSecond: 1.5 });
    expect(stats!.firstTokenMs).not.toBeNull();
  });

  it("sans onToken : appel classique inchangé (stream:false, modèle de texte)", async () => {
    const sent: Record<string, unknown>[] = [];
    const provider = new OllamaProvider({
      baseUrl: "http://ollama", model: "texte", timeoutMs: 5000, contextLimit: 8192, maxOutputTokens: 700,
      fetchImpl: (async (_url: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return Response.json({ model: "texte", response: "ok", done: true }); }) as typeof fetch,
    });
    const res = await provider.generate({ system: "s", prompt: "p", chat: true });
    expect(res.text).toBe("ok");
    expect(sent[0]).toMatchObject({ model: "texte", stream: false, options: { num_ctx: 8192 } });
  });

  it("modèle de discussion absent du serveur : repli sur le modèle de texte", async () => {
    const models: string[] = [];
    const contexts: number[] = [];
    const provider = new OllamaProvider({
      baseUrl: "http://ollama", model: "texte", chatModel: "leger", timeoutMs: 5000, contextLimit: 8192, maxOutputTokens: 700,
      fetchImpl: (async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as { model: string; options: { num_ctx: number } };
        models.push(body.model);
        contexts.push(body.options.num_ctx);
        return body.model === "leger" ? new Response('{"error":"model \\"leger\\" not found"}', { status: 404 }) : ndjson(["ok"]);
      }) as typeof fetch,
    });
    const res = await provider.generate({ system: "s", prompt: "p", chat: true, contextLimit: 2048 }, { onToken: () => undefined });
    expect(res.text).toBe("ok");
    expect(models).toEqual(["leger", "texte"]);
    expect(contexts).toEqual([2048, 8192]);
    await provider.generate({ system: "s", prompt: "p", chat: true, contextLimit: 2048 }, { onToken: () => undefined });
    expect(models.at(-1)).toBe("texte");
    expect(contexts.at(-1)).toBe(8192);
  });

  it("flux coupé avant la fin : erreur claire, jamais une réponse tronquée", async () => {
    const provider = new OllamaProvider({
      baseUrl: "http://ollama", model: "texte", timeoutMs: 5000, contextLimit: 8192, maxOutputTokens: 700,
      fetchImpl: (async () => new Response(JSON.stringify({ response: "Bon", done: false }) + "\n", { status: 200 })) as typeof fetch,
    });
    await expect(provider.generate({ system: "s", prompt: "p" }, { onToken: () => undefined })).rejects.toMatchObject({ code: "unavailable" });
  });
});

function service(fetchImpl: typeof fetch, logger?: AILogger): AIService {
  const provider = new OllamaProvider({ baseUrl: "http://ollama", model: "texte", timeoutMs: 5000, contextLimit: 8192, maxOutputTokens: 700, fetchImpl });
  return new AIService({ provider, concurrency: 1, maxPending: 10, circuitFailures: 5, circuitCooldownMs: 60_000, timeoutMs: 5000, allowFallback: false, chat: { contextLimit: 2048, maxOutputTokens: 250 }, logger, retryDelayMs: 0 });
}

const passages = [{ id: "comptes", question: "Ajouter un compte ?", answer: "Ouvrez Paramètres, puis Comptes." }];

describe("Assistant d'aide au fil de l'eau", () => {
  it("transmet la réponse partielle, puis renvoie la réponse validée ; journalise l'appel", async () => {
    const sent: Record<string, unknown>[] = [];
    const logs: { msg: string; obj: Record<string, unknown> }[] = [];
    const logger: AILogger = { info: (obj, msg) => logs.push({ obj, msg }), warn: (obj, msg) => logs.push({ obj, msg }) };
    const ai = service((async (_u: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return ndjson(HELP_JSON); }) as typeof fetch, logger);
    const partials: string[] = [];
    const res = await ai.answerHelp("org", { question: "Comment ajouter un compte ?", passages }, { onPartial: (p) => partials.push(p) });
    expect(partials[0]).toBe("Ouvrez ");
    expect(partials.at(-1)).toBe('Ouvrez Paramètres, puis "Comptes".');
    expect(res.data.answer).toBe('Ouvrez Paramètres, puis "Comptes".');
    // Sans modèle de discussion à part, le contexte reste celui du modèle de texte (sinon Ollama le rechargerait).
    expect(sent[0]).toMatchObject({ stream: true, options: { num_ctx: 8192, num_predict: 250 } });
    const line = logs.find((l) => l.msg === "ia.appel");
    expect(line?.obj).toMatchObject({ kind: "help_answer", model: "m", outputTokens: 4, streamed: true });
    expect(line?.obj).toHaveProperty("firstTokenMs");
    expect(line?.obj).toHaveProperty("queuePending");
  });

  it("Ollama injoignable une fois : un seul nouvel essai, puis la réponse", async () => {
    let calls = 0;
    const logs: string[] = [];
    const ai = service((async () => { calls++; if (calls === 1) throw new TypeError("fetch failed"); return ndjson(HELP_JSON); }) as typeof fetch, { info: () => undefined, warn: (_o, m) => logs.push(m) });
    const res = await ai.answerHelp("org", { question: "Comment ajouter un compte ?", passages }, { onPartial: () => undefined });
    expect(calls).toBe(2);
    expect(res.data.answer).toContain("Paramètres");
    expect(logs).toContain("ia.nouvel_essai");
  });

  it("Ollama injoignable deux fois : AIError claire (l'appelant affiche la FAQ), journalisée", async () => {
    let calls = 0;
    const logs: string[] = [];
    const ai = service((async () => { calls++; throw new TypeError("fetch failed"); }) as typeof fetch, { info: () => undefined, warn: (_o, m) => logs.push(m) });
    await expect(ai.answerHelp("org", { question: "Comment ajouter un compte ?", passages })).rejects.toBeInstanceOf(AIError);
    expect(calls).toBe(2);
    expect(logs).toContain("ia.erreur");
  });

  it("délai dépassé : jamais retenté (l'attente doublerait)", async () => {
    let calls = 0;
    const ai = service((async () => { calls++; throw new AIError("timeout", "Délai dépassé", true); }) as typeof fetch);
    await expect(ai.answerHelp("org", { question: "Comment ajouter un compte ?", passages })).rejects.toMatchObject({ code: "timeout" });
    expect(calls).toBe(1);
  });
});
