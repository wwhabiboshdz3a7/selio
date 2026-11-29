import { describe, expect, it } from "vitest";
import { DataError } from "../lib/data/types";
import { sessionRefused } from "./layout";

/**
 * Vérification de session : seule une réponse d'authentification (401, 403, compte bloqué) renvoie à la
 * connexion ; trop de requêtes (429), erreur du serveur (5xx) ou serveur injoignable affichent l'écran
 * d'attente (nouvelle tentative automatique), sans déconnecter.
 */
describe("session : refus d'authentification ou panne passagère", () => {
  it("401, 403 et compte bloqué → connexion", () => {
    expect(sessionRefused(new DataError("unauthorized", "Session expirée", 401))).toBe(true);
    expect(sessionRefused(new DataError("forbidden", "Refusé", 403))).toBe(true);
    expect(sessionRefused(new DataError("account_blocked", "Compte bloqué", 403))).toBe(true);
  });

  it("429, 5xx, serveur injoignable, erreur inconnue → écran d'attente, jamais déconnecté", () => {
    expect(sessionRefused(new DataError("rate_limited", "Trop de requêtes", 429))).toBe(false);
    expect(sessionRefused(new DataError("internal", "Erreur", 500))).toBe(false);
    expect(sessionRefused(new DataError("unavailable", "Injoignable", 503))).toBe(false);
    expect(sessionRefused(new Error("réseau"))).toBe(false);
  });
});
