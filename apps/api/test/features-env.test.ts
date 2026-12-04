import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadEnv, radarServicesConfig, trackServicesConfig } from "../src/config";

/**
 * deploy/features.env (interrupteurs versionnés) : l'API de production doit démarrer avec. Une valeur qui la ferait
 * refuser de démarrer fait échouer la Pull Request AVANT le merge (la machine l'appliquerait dans les 5 minutes).
 */
const FILE = fileURLToPath(new URL("../../../deploy/features.env", import.meta.url));
const ALLOWED = ["CLOUD_ENABLED", "CLOUD_CHROMIUM_PATH", "CLOUD_PROFILE_DIR", "CLOUD_HEAVY_ACTIONS", "CLOUD_PRO_OPTION", "CLOUD_MAX_BROWSERS", "CLOUD_ACTIVE_HOURS", "TRACK_LIVE_ENABLED", "TRACK_MAX_PAGES_PER_MINUTE", "TRACK_READ_INTERVAL_MINUTES", "TRACK_SELLER_ANALYSIS_ENABLED", "RADAR_AUTO_ENABLED", "RADAR_AUTO_ORG_IDS", "RADAR_REAL_PURCHASE"];

function features(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(FILE, "utf8").split("\n")) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (m) out[m[1]!] = m[2]!.trim();
  }
  return out;
}

const PROD = { DATABASE_URL: "postgres://x", REDIS_URL: "redis://redis:6379", SECRETS_ENCRYPTION_KEY: "k".repeat(44), NODE_ENV: "production", AI_PROVIDER: "ollama", COOKIE_SECURE: "true" };

describe("deploy/features.env (API)", () => {
  it("seulement des clés autorisées, jamais de secret", () => {
    for (const key of Object.keys(features())) expect(ALLOWED, key).toContain(key);
  });

  it("l'API de production démarre avec ces valeurs", () => {
    const cfg = loadEnv({ ...PROD, ...features() });
    const f = features();
    expect(radarServicesConfig(cfg).radarAutoEnabled).toBe(f.RADAR_AUTO_ENABLED === "true");
    expect(trackServicesConfig(cfg).trackLiveEnabled).toBe(f.TRACK_LIVE_ENABLED === "true");
  });
});
