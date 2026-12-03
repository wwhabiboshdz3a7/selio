import { describe, expect, it } from "vitest";
import { cleanScope, inAccountScope, selectableAccounts } from "./account-scope";

const accounts = [
  { id: "a", provider: "vinted", status: "connected", usage: "sale" },
  { id: "b", provider: "vinted", status: "degraded", usage: "purchase" },
  { id: "c", provider: "vinted", status: "disconnected", usage: "sale" },
  { id: "d", provider: "vinted", status: "connected", usage: "personal" },
  { id: "e", provider: "demo", status: "connected", usage: "sale" },
  { id: "f", provider: "vinted", status: "not_configured", usage: "sale" },
];

describe("sélecteur de compte commun", () => {
  it("ne propose que les comptes Vinted réellement connectés, jamais Perso ni déconnectés", () => {
    expect(selectableAccounts(accounts).map((a) => a.id)).toEqual(["a", "b"]);
  });
  it("liste vide = tous les comptes ; sinon seuls les comptes cochés", () => {
    expect(inAccountScope([], "c")).toBe(true);
    expect(inAccountScope(["a"], "a")).toBe(true);
    expect(inAccountScope(["a"], "b")).toBe(false);
    expect(inAccountScope(["a"], null)).toBe(true);
  });
  it("une sélection perd les comptes déconnectés ou supprimés", () => {
    expect(cleanScope(["a", "c", "zz"], accounts)).toEqual(["a"]);
  });
});
