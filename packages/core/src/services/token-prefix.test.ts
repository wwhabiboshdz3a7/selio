import { describe, expect, it } from "vitest";
import { tokenPrefix } from "./connections";

/** Préfixe public des jetons : toujours au format accepté par l'extension et par l'API (`slx_[a-z0-9]{4,8}`). */
describe("préfixe des jetons d'extension", () => {
  it("10 000 tirages : toujours slx_ + 6 caractères [a-z0-9]", () => {
    for (let i = 0; i < 10_000; i++) expect(tokenPrefix()).toMatch(/^slx_[a-z0-9]{6}$/);
  });
});
