import { describe, expect, it } from "vitest";
import { progressView } from "../src/shared/progress";

describe("progression de la fenêtre Selio", () => {
  it("« 3 sur 30 » et un temps restant arrondi, jamais une heure exacte", () => {
    const now = 1_000_000;
    const v = progressView({ label: "Changement de prix", done: 3, remaining: 27, avgMs: 60_000, at: now }, now);
    expect(v.label).toBe("Changement de prix : 3 sur 30");
    expect(v.eta).toBe("Environ 28 min restantes.");
    expect(v.percent).toBeGreaterThan(0);
    expect(progressView({ label: "Envoi d'une réponse", done: 1, remaining: 0, avgMs: 30_000, at: now }, now).eta).toBe("Dernière action de la série.");
    expect(progressView(null, now).label).toBe("Rien en cours pour l'instant.");
  });
});
