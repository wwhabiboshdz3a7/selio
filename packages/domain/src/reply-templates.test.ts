import { describe, expect, it } from "vitest";
import { keywordSituation } from "@selio/contracts";
import { matchSituation } from "./negotiation-situations";
import { REPLY_TEMPLATE_LIBRARY, mapTemplateVariables, parseRepliesExport } from "./reply-templates";

describe("réponses types", () => {
  it("bibliothèque : valide, identifiants uniques, gabarits sans prix imposé, reconnue sur des questions banales", () => {
    expect(REPLY_TEMPLATE_LIBRARY.length).toBeGreaterThanOrEqual(15);
    expect(new Set(REPLY_TEMPLATE_LIBRARY.map((r) => r.id)).size).toBe(REPLY_TEMPLATE_LIBRARY.length);
    for (const r of REPLY_TEMPLATE_LIBRARY) expect(keywordSituation.safeParse(r).success, r.id).toBe(true);
    expect(matchSituation("Bonjour, il est toujours dispo ?", REPLY_TEMPLATE_LIBRARY)?.situation.id).toBe("type-dispo");
    expect(matchSituation("On peut faire en main propre ?", REPLY_TEMPLATE_LIBRARY)?.situation.id).toBe("type-main-propre");
  });

  it("variables d'un autre outil ramenées à celles de Selio", () => {
    expect(mapTemplateVariables("Bonjour {{prénom}}, {produit} à [prix]")).toBe("Bonjour {prenom}, {article} à {prix}");
    expect(mapTemplateVariables("Salut %username% !")).toBe("Salut {prenom} !");
  });

  it("export Bleam : JSON, CSV ou texte en blocs, mots-clés tirés du titre", () => {
    const json = parseRepliesExport(JSON.stringify({ messages: [{ title: "Disponibilité", content: "Bonjour {pseudo}, oui il est dispo" }, { title: "Vide", content: "" }] }));
    expect(json.replies).toHaveLength(1);
    expect(json.replies[0]).toMatchObject({ name: "Disponibilité", keywords: ["disponibilité"], response: { kind: "template", template: "Bonjour {prenom}, oui il est dispo" } });
    expect(json.warnings[0]).toMatch(/1 réponse\(s\) ignorée/);
    const csv = parseRepliesExport("titre;message;mots_cles\nEnvoi;J'envoie sous 48 h;envoi, livraison\n");
    expect(csv.replies[0]).toMatchObject({ name: "Envoi", keywords: ["envoi", "livraison"] });
    const blocks = parseRepliesExport("Lots :\nJe fais des lots avec remise\n\nMesures\nLes mesures sont dans l'annonce");
    expect(blocks.replies.map((r) => r.name)).toEqual(["Lots", "Mesures"]);
    for (const r of [...json.replies, ...csv.replies, ...blocks.replies]) expect(keywordSituation.safeParse(r).success).toBe(true);
    expect(parseRepliesExport("").warnings[0]).toMatch(/vide/);
  });
});

import { responseVerdict } from "./bot";
describe("analyse des réponses : verdict en mots simples", () => {
  it("trop tôt, excellent (8 %), bon, moyen (4 à 5 %), faible", () => {
    expect(responseVerdict({ sent: 0, replied: 0, converted: 0 }).level).toBe("too_early");
    expect(responseVerdict({ sent: 10, replied: 5, converted: 2 }).level).toBe("too_early");
    expect(responseVerdict({ sent: 100, replied: 30, converted: 8 }).level).toBe("excellent");
    expect(responseVerdict({ sent: 100, replied: 30, converted: 6 }).level).toBe("good");
    expect(responseVerdict({ sent: 100, replied: 30, converted: 4 }).level).toBe("average");
    expect(responseVerdict({ sent: 100, replied: 30, converted: 2 }).level).toBe("low");
    expect(responseVerdict({ sent: 100, replied: 30, converted: 8 }).conversionRate).toBeCloseTo(0.08);
  });
});
