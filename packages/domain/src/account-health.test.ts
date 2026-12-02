import { describe, expect, it } from "vitest";
import { accountHealth } from "./account-health";

const base = { pausedReason: null, signals: [], pacingFactor: 1, pacingUntil: null, actionsDone: 0, actionsFailed: 0 };

describe("état d'un compte Vinted", () => {
  it("pause venue de Vinted : en pause, message rassurant et quoi faire", () => {
    const h = accountHealth({ ...base, pausedReason: "captcha" });
    expect(h.level).toBe("paused");
    expect(h.message).toContain("CAPTCHA");
    expect(h.advice.length).toBeGreaterThan(0);
  });
  it("rythme ralenti, puis à surveiller (signal ancien ou trop d'échecs), sinon tout va bien", () => {
    expect(accountHealth({ ...base, signals: [{ reason: "warning", at: "2026-11-20T10:00:00Z" }], pacingFactor: 2, pacingUntil: "2026-12-10T10:00:00Z" }).level).toBe("slowed");
    expect(accountHealth({ ...base, signals: [{ reason: "warning", at: "2026-11-05T10:00:00Z" }] }).level).toBe("watch");
    expect(accountHealth({ ...base, actionsDone: 3, actionsFailed: 4 }).level).toBe("watch");
    expect(accountHealth({ ...base, actionsDone: 12, actionsFailed: 1 })).toMatchObject({ level: "ok", message: expect.stringContaining("12 actions réussies") });
    expect(accountHealth({ ...base, pausedReason: "client" }).level).toBe("paused");
  });
});
