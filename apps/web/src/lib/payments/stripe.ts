/**
 * Page de paiement hébergée par Stripe (Checkout) : le navigateur est redirigé vers l'adresse renvoyée par
 * POST /api/billing/checkout (ou /api/billing/card), la carte est saisie chez Stripe et aucune donnée de carte ne
 * transite par Selio. Stripe ramène ensuite le client sur la page Abonnement avec `?paiement=ok` (ou
 * `?paiement=annule`). La confirmation finale vient toujours du webhook, jamais du retour seul : la page attend
 * que l'abonnement change (même mécanisme que le formulaire Revolut).
 */

export type StripePurpose = "trial" | "payment" | "card";

const STORAGE_KEY = "selio.stripe-checkout";
/** Un retour plus vieux que ceci n'est plus rattaché à la redirection (onglet resté ouvert). */
const MAX_AGE_MS = 2 * 3_600_000;

interface PendingCheckout {
  purpose: StripePurpose;
  snapshot: string;
  at: number;
}

let navigateOverride: ((url: string) => void) | null = null;

/** Tests : remplace la redirection réelle (null = retour au réel). */
export function setStripeNavigateForTests(fn: ((url: string) => void) | null): void {
  navigateOverride = fn;
}

/** Adresse acceptée : seulement une page Stripe en https (jamais une adresse arbitraire renvoyée par erreur). */
export function isStripeCheckoutUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "checkout.stripe.com" || u.hostname.endsWith(".stripe.com"));
  } catch {
    return false;
  }
}

/** Retient ce que la redirection doit confirmer, puis ouvre la page Stripe. Faux si l'adresse est refusée. */
export function redirectToStripeCheckout(url: string, purpose: StripePurpose, snapshot: string): boolean {
  if (!isStripeCheckoutUrl(url)) return false;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ purpose, snapshot, at: Date.now() } satisfies PendingCheckout));
  } catch {
    // Stockage indisponible : le retour affichera seulement « en cours de confirmation ».
  }
  (navigateOverride ?? ((u: string) => window.location.assign(u)))(url);
  return true;
}

/**
 * Lit le retour de Stripe dans l'adresse (`paiement=ok|annule`) et ce que la redirection attendait. Rend null
 * hors retour. Le paramètre est consommé par l'appelant (`cleanStripeReturn`).
 */
export function readStripeReturn(search: string, now = Date.now()): { status: "ok" | "cancelled"; purpose: StripePurpose; snapshot: string | null } | null {
  const params = new URLSearchParams(search);
  const v = params.get("paiement");
  if (v !== "ok" && v !== "annule") return null;
  let pending: PendingCheckout | null = null;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    sessionStorage.removeItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<PendingCheckout>) : null;
    if (parsed && (parsed.purpose === "trial" || parsed.purpose === "payment" || parsed.purpose === "card") && typeof parsed.snapshot === "string" && typeof parsed.at === "number" && now - parsed.at < MAX_AGE_MS) {
      pending = parsed as PendingCheckout;
    }
  } catch {
    pending = null;
  }
  return { status: v === "ok" ? "ok" : "cancelled", purpose: pending?.purpose ?? "payment", snapshot: pending?.snapshot ?? null };
}

/** Adresse sans les paramètres de retour (pour qu'un rechargement ne rejoue pas le retour). */
export function cleanStripeReturn(search: string): string {
  const params = new URLSearchParams(search);
  params.delete("paiement");
  params.delete("session");
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

/** Message quand l'adresse de la page de paiement est refusée. */
export const STRIPE_REDIRECT_ERROR = "La page de paiement sécurisée de Stripe n'a pas pu s'ouvrir. Rien n'a été débité : réessayez dans un instant.";
