import { describe, expect, it } from "vitest";
import { answerFromHelp } from "@selio/domain/help";
import { parseAssistantAction } from "@selio/domain";
import { ASSISTANT_SUGGESTIONS } from "./AssistantLauncher";

describe("assistant : suggestions", () => {
  it("chaque suggestion est une action directe ou trouve une vraie réponse dans l'aide (jamais de fonction fermée proposée)", () => {
    for (const q of ASSISTANT_SUGGESTIONS) {
      expect(parseAssistantAction(q) !== null || answerFromHelp(q).found, q).toBe(true);
    }
    // Les trois premières montrent ce que l'assistant sait faire de lui-même.
    expect(ASSISTANT_SUGGESTIONS.slice(0, 3).map((q) => parseAssistantAction(q)?.kind)).toEqual(["sell", "find", "figures"]);
    expect(ASSISTANT_SUGGESTIONS.join(" ")).not.toMatch(/baisser le prix/i);
  });
});
