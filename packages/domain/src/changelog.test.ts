import { describe, expect, it } from "vitest";
import { CHANGELOG, changelogDateLabel } from "./changelog";

describe("nouveautés (changelog)", () => {
  it("plus récentes d'abord, identifiants uniques, étapes et liens internes", () => {
    const dates = CHANGELOG.map((e) => e.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(new Set(CHANGELOG.map((e) => e.id)).size).toBe(CHANGELOG.length);
    for (const e of CHANGELOG) {
      expect(e.steps.length, e.id).toBeGreaterThan(0);
      if (e.link) expect(e.link.href, e.id).toMatch(/^\/(app|studio|track|bot|cloud)(\/|$)/);
    }
    expect(changelogDateLabel("2026-12-02")).toBe("2 décembre 2026");
  });
});
