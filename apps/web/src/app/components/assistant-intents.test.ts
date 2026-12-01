import { describe, expect, it } from "vitest";
import { matchIntents } from "./assistant-intents";

const first = (q: string) => matchIntents(q)[0]?.path ?? null;

describe("assistant : « je veux faire… » → le bon menu", () => {
  it("trouve la destination", () => {
    expect(first("Je veux ajouter un compte")).toBe("/app/accounts");
    expect(first("comment baisser le prix d'une annonce ?")).toBe("/app/dressing");
    expect(first("Je veux créer une annonce")).toBe("/studio");
    expect(first("envoyer les photos du téléphone")).toBe("/studio/depot");
    expect(first("inviter un collaborateur")).toBe("/agents");
    expect(first("payer mon abonnement")).toBe("/app/settings/billing");
    expect(first("régler la négociation")).toBe("/app/automatisation/negociation");
    expect(first("activer la réponse automatique")).toBe("/app/automatisation/reponse");
  });
  it("rien quand la demande ne correspond à aucun menu", () => {
    expect(matchIntents("quelle météo demain")).toEqual([]);
  });
});
