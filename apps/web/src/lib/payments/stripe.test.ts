import { afterEach, describe, expect, it } from "vitest";
import { cleanStripeReturn, isStripeCheckoutUrl, readStripeReturn, redirectToStripeCheckout, setStripeNavigateForTests } from "./stripe";

describe("page de paiement Stripe (navigateur)", () => {
  afterEach(() => {
    setStripeNavigateForTests(null);
    sessionStorage.clear();
  });

  it("n'ouvre qu'une page Stripe en https, et retient ce que le retour doit confirmer", () => {
    expect(isStripeCheckoutUrl("https://checkout.stripe.com/c/pay/cs_test_1")).toBe(true);
    expect(isStripeCheckoutUrl("http://checkout.stripe.com/c/pay/cs_test_1")).toBe(false);
    expect(isStripeCheckoutUrl("https://stripe.com.pirate.example/")).toBe(false);
    expect(isStripeCheckoutUrl(null)).toBe(false);
    const opened: string[] = [];
    setStripeNavigateForTests((u) => opened.push(u));
    expect(redirectToStripeCheckout("https://evil.example/pay", "trial", "snap")).toBe(false);
    expect(redirectToStripeCheckout("https://checkout.stripe.com/c/pay/cs_test_1", "trial", "snap")).toBe(true);
    expect(opened).toEqual(["https://checkout.stripe.com/c/pay/cs_test_1"]);
    expect(readStripeReturn("?paiement=ok&session=cs_test_1")).toEqual({ status: "ok", purpose: "trial", snapshot: "snap" });
    // Consommé : un rechargement ne le rejoue pas.
    expect(readStripeReturn("?paiement=ok")).toEqual({ status: "ok", purpose: "payment", snapshot: null });
  });

  it("lit l'annulation, ignore une adresse sans retour, nettoie les paramètres", () => {
    expect(readStripeReturn("?onglet=factures")).toBeNull();
    expect(readStripeReturn("?paiement=annule")).toMatchObject({ status: "cancelled" });
    expect(cleanStripeReturn("?paiement=ok&session=cs_1&onglet=factures")).toBe("?onglet=factures");
    expect(cleanStripeReturn("?paiement=annule")).toBe("");
  });
});
