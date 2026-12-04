import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { cloudRunnable, loadEnv } from "./config";

/** deploy/features.env (interrupteurs versionnés) : le worker de production doit démarrer avec, Cloud compris. */
const FILE = fileURLToPath(new URL("../../../deploy/features.env", import.meta.url));

function features(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(FILE, "utf8").split("\n")) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (m) out[m[1]!] = m[2]!.trim();
  }
  return out;
}

const PROD = { DATABASE_URL: "postgres://x", REDIS_URL: "redis://redis:6379", SECRETS_ENCRYPTION_KEY: "k".repeat(44), NODE_ENV: "production", AI_PROVIDER: "ollama" };

describe("deploy/features.env (worker)", () => {
  it("le worker de production démarre avec ces valeurs ; Cloud ouvert = Chromium indiqué", () => {
    const f = features();
    const cfg = loadEnv({ ...PROD, ...f });
    if (f.CLOUD_ENABLED === "true") expect(cloudRunnable(cfg)).toBe(true);
  });
});
