import { describe, expect, it } from "vitest";
import { helpEntries } from "./help";
import { PAGE_INFOS, pageInfoFor } from "./page-info";

describe("boutons info des pages", () => {
  it("chaque explication renvoie à une réponse de l'aide qui existe, et reste courte", () => {
    const ids = new Set(helpEntries().map((e) => e.id));
    for (const p of PAGE_INFOS) {
      if (p.helpId) expect(ids.has(p.helpId), `${p.path} → ${p.helpId}`).toBe(true);
      expect(p.text.length, p.path).toBeLessThanOrEqual(220);
    }
    expect(new Set(PAGE_INFOS.map((p) => p.path)).size).toBe(PAGE_INFOS.length);
  });

  it("retrouve la page par son adresse, identifiants compris, sans « ? » ni « # »", () => {
    expect(pageInfoFor("/app/automatisation/negociation")?.helpId).toBe("tuto-negociation-ia");
    expect(pageInfoFor("/app/automatisation/negociation/?x=1#a")?.helpId).toBe("tuto-negociation-ia");
    expect(pageInfoFor("/app/items/abc-123")?.helpId).toBe("calcul-marge");
    expect(pageInfoFor("/app/items/new")?.helpId).toBe("prix-plancher");
    expect(pageInfoFor("/app/messages/conv-001")?.helpId).toBe("decision-offre");
    expect(pageInfoFor("/app/inconnue")).toBeNull();
  });
});
