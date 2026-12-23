import { afterEach, describe, expect, it, vi } from "vitest";
import vision, { flashModels, geminiKeys, spread, tryOrder } from "../functions/vision.mts";

const ENV_KEYS = ["GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3", "GEMINI_API_KEYS", "URL"];
const K1 = "AIzaSyA_premiere_cle_000000000000000";
const K2 = "AIzaSyB_deuxieme_cle_00000000000000";
const K3 = "AIzaSyC_troisieme_cle_0000000000000";

afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of ENV_KEYS) delete process.env[k];
});

const post = (body: unknown, ticket = "t".repeat(43)) => new Request("https://seliovprod.netlify.app/fn/vision/chat/completions", { method: "POST", headers: { authorization: `Bearer ${ticket}`, "content-type": "application/json" }, body: JSON.stringify(body) });

describe("relais des photos vers Gemini (fonction Netlify)", () => {
  it("lit 1, 2 ou plusieurs clés, sans doublon ni valeur invalide", () => {
    expect(geminiKeys({ GEMINI_API_KEY: K1, GEMINI_API_KEY_2: K2, GEMINI_API_KEYS: `${K3}, ${K1}, pas une clé !` })).toEqual([K1, K2, K3]);
    expect(geminiKeys({})).toEqual([]);
    // Clé au format récent (avec des points) et espaces collés par erreur.
    expect(geminiKeys({ GEMINI_API_KEY: " AQ.Ab8RN6Lz-exemple.de.cle_recente_0000 \n" })).toEqual(["AQ.Ab8RN6Lz-exemple.de.cle_recente_0000"]);
    // Autres noms acceptés, dans l'ordre naturel des numéros ; guillemets collés par erreur retirés.
    expect(geminiKeys({ GEMINI_KEY_10: K3, GEMINI_KEY_2: K2, GEMINI_KEY_1: `"${K1}"`, AUTRE: K3 })).toEqual([K1, K2, K3]);
  });

  it("GET : dit si c'est prêt et combien de clés, jamais leur valeur", async () => {
    process.env.GEMINI_API_KEY = K1;
    process.env.GEMINI_API_KEY_2 = K2;
    const res = await vision(new Request("https://x/fn/vision"));
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ configured: true, keys: 2, names: ["GEMINI_API_KEY", "GEMINI_API_KEY_2"] });
    expect(text).not.toContain("AIza");
  });

  it("ticket vérifié par l'API, puis clé suivante si la première a atteint son quota", async () => {
    process.env.GEMINI_API_KEY = K1;
    process.env.GEMINI_API_KEY_2 = K2;
    process.env.URL = "https://seliovprod.netlify.app";
    const calls: string[] = [];
    vi.spyOn(Math, "random").mockReturnValueOnce(0);
    expect(spread(["a", "b", "c"], 1)).toEqual(["b", "c", "a"]);
    vi.stubGlobal("fetch", async (url: string, init: { headers: Record<string, string> }) => {
      if (url.endsWith("/api/ai-relay/verify")) {
        calls.push("verify");
        return new Response("{}", { status: 200 });
      }
      const key = init.headers.authorization.replace("Bearer ", "");
      calls.push(key === K1 ? "cle1" : "cle2");
      return key === K1 ? new Response("quota", { status: 429 }) : new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 });
    });
    const res = await vision(post({ model: "gemini-2.5-flash", messages: [] }));
    expect(res.status).toBe(200);
    expect(calls).toEqual(["verify", "cle1", "cle2"]);
  });

  it("refuse sans ticket valide, un modèle autre que Gemini, ou quand aucune clé n'est réglée", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 403 }));
    expect((await vision(post({ model: "gemini-2.5-flash" }))).status).toBe(503);
    process.env.GEMINI_API_KEY = K1;
    expect((await vision(post({ model: "gemini-2.5-flash" }))).status).toBe(503);
    expect((await vision(post({ model: "gpt-4o" }))).status).toBe(400);
    expect((await vision(post({ model: "gemini-2.5-flash" }, "court"))).status).toBe(400);
  });

  it("toutes les clés refusées : 502, pour que la machine passe au relais suivant puis au modèle local", async () => {
    process.env.GEMINI_API_KEY = K1;
    vi.stubGlobal("fetch", async (url: string) => (url.endsWith("/verify") ? new Response("{}", { status: 200 }) : new Response("non", { status: 403 })));
    expect((await vision(post({ model: "gemini-2.5-flash" }))).status).toBe(502);
  });

  it("modèles : la dernière version « Flash » d'abord, puis les « Lite » ; ni image générée, ni voix, ni essai", () => {
    const m = (name: string, ...methods: string[]) => ({ name: `models/${name}`, supportedGenerationMethods: methods.length ? methods : ["generateContent"] });
    expect(flashModels({ models: [m("gemini-3.1-flash-lite"), m("gemini-3.6-flash"), m("gemini-3.8-flash"), m("gemini-3.8-flash-preview-tts"), m("gemini-3.1-flash-image"), m("gemini-4-pro"), m("gemini-3.9-flash", "bidiGenerateContent"), m("gemini-3.6-flash-001")] })).toEqual(["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.6-flash-001", "gemini-3.1-flash-lite"]);
    expect(flashModels(null)).toEqual([]);
  });

  it("modèle retiré par Google : un autre modèle proposé à la clé répond, sans rien changer dans Selio", async () => {
    process.env.GEMINI_API_KEY = K1;
    const models: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: { body?: string }) => {
      if (url.endsWith("/verify")) return new Response("{}", { status: 200 });
      if (url.includes("/v1beta/models?")) return new Response(JSON.stringify({ models: [{ name: "models/gemini-9-flash", supportedGenerationMethods: ["generateContent"] }] }), { status: 200 });
      const model = (JSON.parse(init.body!) as { model: string }).model;
      models.push(model);
      return model === "gemini-9-flash" ? new Response("{}", { status: 200 }) : new Response("introuvable", { status: 404 });
    });
    const res = await vision(post({ model: "gemini-ancien-flash", messages: [] }));
    expect([res.status, res.headers.get("x-selio-model"), models]).toEqual([200, "gemini-9-flash", ["gemini-ancien-flash", "gemini-9-flash"]]);
  });

  it("modèle surchargé (503) sur une clé : la clé suivante est essayée avec le même modèle", async () => {
    process.env.GEMINI_API_KEY = K1;
    process.env.GEMINI_API_KEY_2 = K2;
    vi.spyOn(Math, "random").mockReturnValueOnce(0);
    vi.stubGlobal("fetch", async (url: string, init: { headers: Record<string, string> }) => (url.endsWith("/verify") ? new Response("{}", { status: 200 }) : new Response("{}", { status: init.headers.authorization.endsWith(K1) ? 503 : 200 })));
    const res = await vision(post({ model: "gemini-3.5-flash-lite", messages: [] }));
    expect([res.status, res.headers.get("x-selio-model")]).toEqual([200, "gemini-3.5-flash-lite"]);
  });

  it("modèle surchargé (503) sur toutes les clés : on change de modèle, « Lite » compris", async () => {
    process.env.GEMINI_API_KEY = K1;
    process.env.GEMINI_API_KEY_2 = K2;
    const models: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: { body?: string }) => {
      if (url.endsWith("/verify")) return new Response("{}", { status: 200 });
      const model = (JSON.parse(init.body!) as { model: string }).model;
      models.push(model);
      return new Response("{}", { status: model === "gemini-9-flash" ? 200 : 503 });
    });
    // Liste des modèles gardée du test précédent (une heure).
    expect((await vision(post({ model: "gemini-flash-latest", messages: [] }))).status).toBe(200);
    expect(models).toEqual(["gemini-flash-latest", "gemini-flash-latest", "gemini-9-flash"]);
    expect(tryOrder(["a-flash", "b-flash", "a-flash-lite"])).toEqual(["a-flash", "a-flash-lite", "b-flash"]);
  });

  it("réglage de réflexion refusé par le modèle : même demande sans lui", async () => {
    process.env.GEMINI_API_KEY = K1;
    const sent: boolean[] = [];
    vi.stubGlobal("fetch", async (url: string, init: { body?: string }) => {
      if (url.endsWith("/verify")) return new Response("{}", { status: 200 });
      const has = "reasoning_effort" in (JSON.parse(init.body!) as object);
      sent.push(has);
      return new Response("{}", { status: has ? 400 : 200 });
    });
    expect((await vision(post({ model: "gemini-flash-latest", reasoning_effort: "low", messages: [] }))).status).toBe(200);
    expect(sent).toEqual([true, false]);
  });

  it("essai réel (?test=1) : état des clés et du modèle, jamais une valeur de clé", async () => {
    process.env.GEMINI_API_KEY = K1;
    process.env.GEMINI_API_KEY_2 = K2;
    vi.stubGlobal("fetch", async (url: string, init: { headers: Record<string, string> }) => {
      if (url.includes("/v1beta/models?")) return init.headers["x-goog-api-key"] === K1 ? new Response("non", { status: 400 }) : new Response(JSON.stringify({ models: [{ name: "models/gemini-9-flash", supportedGenerationMethods: ["generateContent"] }] }), { status: 200 });
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 });
    });
    const text = await (await vision(new Request("https://x/fn/vision?test=1"))).text();
    expect(JSON.parse(text)).toMatchObject({ working: true, keys: [{ name: "GEMINI_API_KEY", status: 400, models: 0 }, { name: "GEMINI_API_KEY_2", status: 200, models: 1 }] });
    expect(text).not.toContain("AIza");
  });
});
