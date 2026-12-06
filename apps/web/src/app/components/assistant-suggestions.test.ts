import { describe, expect, it } from "vitest";
import { answerFromHelp } from "@selio/domain/help";
import { ASSISTANT_SUGGESTIONS } from "./AssistantLauncher";

describe("assistant : suggestions", () => {
  it("chaque suggestion trouve une vraie réponse dans l'aide (jamais de fonction fermée proposée)", () => {
    for (const q of ASSISTANT_SUGGESTIONS) {
      const a = answerFromHelp(q);
      expect(a.found, q).toBe(true);
    }
    expect(ASSISTANT_SUGGESTIONS.join(" ")).not.toMatch(/baisser le prix/i);
  });
});
