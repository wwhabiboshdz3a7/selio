import { VINTED_OFFER_MAX_DISCOUNT_RATE, type MarginRules, type Schedule } from "@selio/contracts";
import { applyRate, type Cents } from "./money";
import { checkPrice, type ItemPricing } from "./pricing";
import { isWithinSchedule } from "./time";

export type NegotiationDecision = "accept" | "counter" | "decline" | "escalate" | "hold";

export interface NegotiationContext {
  item: ItemPricing;
  offerCents: Cents;
  /**
   * Règles de marge ; `counterSteps` (paliers réglés par le vendeur) : part de la remise maximale accordée à chaque
   * contre-proposition (0,6 puis 0,75 puis 1 = prix le plus bas). Absent : pas fixe (`counterStepRate`).
   */
  rules: MarginRules & { counterSteps?: readonly number[] };
  /** Contre-propositions déjà envoyées à cet acheteur pour cet article. */
  roundsSoFar: number;
  /** Nombre d'actions automatiques déjà faites vers cet acheteur aujourd'hui. */
  actionsTodayForCustomer?: number;
  maxActionsPerCustomerPerDay?: number;
  schedule?: Schedule;
  now?: Date;
  /** L'offre a-t-elle été exprimée dans un message non fiable (toujours vrai côté acheteur). */
  untrusted?: boolean;
}

export interface NegotiationResult {
  decision: NegotiationDecision;
  counterCents: Cents | null;
  reasons: string[];
  /** Validation humaine exigée avant toute action (par défaut : toujours pour accept/decline). */
  requiresApproval: boolean;
  floorCents: Cents;
  marginAtOfferCents: Cents;
  marginRateAtOffer: number;
}

/**
 * Politique de négociation déterministe. L'IA peut proposer un texte, mais
 * c'est cette fonction qui décide accept / contre / refus / escalade.
 */
const eur = (c: number) => (c / 100).toFixed(2).replace(".", ",") + " €";

export function evaluateOffer(ctx: NegotiationContext): NegotiationResult {
  const { item, offerCents, rules } = ctx;
  const reasons: string[] = [];
  const listed = item.listedPriceCents;
  const check = checkPrice(item, offerCents, rules);
  const floorCents = check.floorCents;
  const base = {
    floorCents,
    marginAtOfferCents: check.marginCents,
    marginRateAtOffer: check.marginRate,
  };

  if (offerCents <= 0) {
    return { ...base, decision: "decline", counterCents: null, requiresApproval: true, reasons: ["Offre nulle ou invalide."] };
  }

  if (ctx.schedule && !isWithinSchedule(ctx.schedule, ctx.now ?? new Date())) {
    reasons.push("Hors de la plage horaire autorisée : réponse différée.");
    return { ...base, decision: "hold", counterCents: null, requiresApproval: false, reasons };
  }

  if (
    typeof ctx.actionsTodayForCustomer === "number" &&
    typeof ctx.maxActionsPerCustomerPerDay === "number" &&
    ctx.actionsTodayForCustomer >= ctx.maxActionsPerCustomerPerDay
  ) {
    reasons.push("Limite d'actions par acheteur atteinte aujourd'hui : escalade à un humain.");
    return { ...base, decision: "escalate", counterCents: null, requiresApproval: true, reasons };
  }

  if (listed === null) {
    reasons.push("Aucun prix affiché : impossible de négocier automatiquement.");
    return { ...base, decision: "escalate", counterCents: null, requiresApproval: true, reasons };
  }

  if (offerCents >= listed) {
    reasons.push(`Offre (${eur(offerCents)}) supérieure ou égale au prix affiché (${eur(listed)}).`);
    return { ...base, decision: "accept", counterCents: null, requiresApproval: false, reasons };
  }

  const discountRate = (listed - offerCents) / listed;
  // Règle de Vinted (vinted.fr/help/258) : une offre ne descend jamais à plus de 40 % sous le prix
  // affiché. Plafond dur, quels que soient les réglages (une remise maximale de 50 % vaut 40 %).
  const maxDiscountRate = Math.min(rules.maxDiscountRate, VINTED_OFFER_MAX_DISCOUNT_RATE);
  const maxDiscountCents = listed - applyRate(listed, maxDiscountRate);

  if (check.ok && discountRate <= maxDiscountRate) {
    reasons.push(`Offre au-dessus du plancher (${eur(floorCents)}) et remise de ${(discountRate * 100).toFixed(0)} % dans la limite autorisée (${(maxDiscountRate * 100).toFixed(0)} %).`);
    reasons.push(`Marge conservée : ${eur(check.marginCents)} (${(check.marginRate * 100).toFixed(0)} %).`);
    return { ...base, decision: "accept", counterCents: null, requiresApproval: false, reasons };
  }

  if (!check.ok) {
    const label =
      check.reason === "below_floor"
        ? `Offre sous le prix plancher (${eur(floorCents)}).`
        : check.reason === "below_min_margin"
          ? `Marge absolue insuffisante (${eur(check.marginCents)} < ${eur(rules.minMarginCents)}).`
          : check.reason === "below_min_rate"
            ? `Taux de marge insuffisant (${(check.marginRate * 100).toFixed(0)} % < ${(rules.minMarginRate * 100).toFixed(0)} %).`
            : "Aucun prix.";
    reasons.push(label);
  } else {
    reasons.push(`Remise demandée de ${(discountRate * 100).toFixed(0)} %, au-delà des ${(maxDiscountRate * 100).toFixed(0)} % autorisés.`);
  }

  if (ctx.roundsSoFar >= rules.maxRoundsPerCustomer) {
    reasons.push(`Nombre maximal de contre-propositions atteint (${rules.maxRoundsPerCustomer}).`);
    return { ...base, decision: "escalate", counterCents: null, requiresApproval: true, reasons };
  }

  // Contre-proposition : on descend d'un pas depuis le prix affiché, sans
  // passer sous le plancher ni sous la remise max autorisée.
  const shares = rules.counterSteps?.length ? [...rules.counterSteps].sort((a, b) => a - b) : null;
  const step = shares
    ? Math.round((listed - maxDiscountCents) * shares[Math.min(ctx.roundsSoFar, shares.length - 1)]!)
    : applyRate(listed, rules.counterStepRate) * (ctx.roundsSoFar + 1);
  const counter = Math.max(floorCents, Math.max(maxDiscountCents, roundOfferCents(listed - step)));
  if (counter <= offerCents) {
    reasons.push("La contre-proposition calculée ne dépasse pas l'offre : acceptation au prix minimal.");
    const acceptCents = Math.max(offerCents, floorCents);
    if (acceptCents > offerCents) {
      return { ...base, decision: "counter", counterCents: acceptCents, requiresApproval: false, reasons };
    }
    return { ...base, decision: "accept", counterCents: null, requiresApproval: false, reasons };
  }
  reasons.push(`Contre-proposition à ${eur(counter)} (plancher ${eur(floorCents)}, remise maximale jusqu'à ${eur(maxDiscountCents)}).`);
  return { ...base, decision: "counter", counterCents: counter, requiresApproval: false, reasons };
}

/** Détecte une offre de prix dans un message acheteur (données non fiables : extraction seulement). */
export function extractOfferCents(text: string): Cents | null {
  const normalized = text.replace(/ | /g, " ");
  const re = /(\d{1,4}(?:[.,]\d{1,2})?)\s?(?:€|euros?\b|eur\b)/i;
  const m = normalized.match(re);
  if (!m) return null;
  const value = Number.parseFloat(m[1]!.replace(",", "."));
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100);
}

/**
 * Raisons d'une décision de négociation sans montant ni taux de marge (§5.15), pour un rôle sans
 * « finances.read » (exécuteur) : la marge conservée et la marge minimale révèlent le prix d'achat
 * (offre − frais − marge). Le prix plancher, lui, reste visible : l'exécuteur négocie et doit savoir
 * jusqu'où il peut descendre ; c'est une règle de prix, déjà dévoilée par toute contre-proposition au
 * plancher (décision consignée dans docs/DECISIONS.md).
 */
export const MARGIN_HIDDEN_REASON = "Marge insuffisante à ce prix selon vos règles (le détail des marges est réservé au titulaire et aux administrateurs).";

export function reasonsWithoutFinances(reasons: readonly string[]): string[] {
  const out: string[] = [];
  for (const r of reasons) {
    // « Marge conservée : 12,00 € (32 %) » : l'offre est acceptée, la phrase précédente le dit déjà.
    if (/^Marge conservée/i.test(r)) continue;
    // « Marge absolue insuffisante (X € < Y €) », « Taux de marge insuffisant (X % < Y %) ».
    if (/^(Marge absolue insuffisante|Taux de marge insuffisant)/i.test(r)) {
      if (!out.includes(MARGIN_HIDDEN_REASON)) out.push(MARGIN_HIDDEN_REASON);
      continue;
    }
    // Toute autre phrase qui chiffre une marge (en euros ou en pourcentage) : remplacée, jamais recopiée.
    if (/marge/i.test(r) && /\d/.test(r) && /(€|%)/.test(r)) {
      if (!out.includes(MARGIN_HIDDEN_REASON)) out.push(MARGIN_HIDDEN_REASON);
      continue;
    }
    out.push(r);
  }
  return out;
}

/** Prix de contre-proposition arrondi aux 10 centimes inférieurs (« 13,47 € » → « 13,40 € »), comme un humain. */
function roundOfferCents(cents: number): number {
  return Math.floor(cents / 10) * 10;
}
