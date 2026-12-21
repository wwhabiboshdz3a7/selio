import { afterEach, describe, expect, it, vi } from "vitest";
import vision, { geminiKeys } from "../functions/vision.mts";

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
});
