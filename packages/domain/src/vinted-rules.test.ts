import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  FAVORITES_CADENCE_MINUTES_DEFAULT, FAVORITES_CADENCE_MINUTES_MIN, FAVORITES_MAX_MESSAGES_PER_BUYER_PER_24H, PACING_ADJUST_DAYS, PACING_MAX_FACTOR,
  VINTED_LIMITS_DEFAULTS, VINTED_OFFER_MAX_DISCOUNT_RATE, VINTED_OFFER_VALIDITY_HOURS, VINTED_RULE_SOURCES, automationSettings, marginRules, negotiationAutomation,
} from "@selio/contracts";
import { decideFavoriteMessage, favoriteOfferCents, favoritesCadenceMinutes, favoritesMaxPerBuyer, type FavoriteContext } from "./favorites";
import { evaluateBundleOffer } from "./negotiation-lots";
import { evaluateOffer } from "./negotiation";
import { PACING_DEFAULT, pacedDelay, pacingCalibration, pacingNotice } from "./pacing";

const DAY = 86_400_000;
const at = (iso: string) => new Date(iso);

describe("valeurs par défaut (D66) : une seule source dans les contrats", () => {
  it("favoris : cadence 5 min (3 au moins), 2 messages par acheteur sur 24 h, envoi dès le favori vu", () => {
    const f = automationSettings.parse({}).favorites;
    expect(FAVORITES_CADENCE_MINUTES_DEFAULT).toBe(5);
    expect(FAVORITES_CADENCE_MINUTES_MIN).toBe(3);
    expect(f).toMatchObject({ cadenceMinutes: 5, delayMinutes: 0, maxMessagesPerBuyerPer24h: 2, onlyOncePerBuyer: false });
    expect(automationSettings.shape.favorites.safeParse({ cadenceMinutes: 2 }).success).toBe(false);
    expect(automationSettings.shape.favorites.safeParse({ maxMessagesPerBuyerPer24h: 3 }).success).toBe(false);
  });
  it("offres : 40 % de remise au plus (règle de Vinted), validité de 24 h, limites de Selio 3 / 24 h / 60 s", () => {
    expect(VINTED_OFFER_MAX_DISCOUNT_RATE).toBe(0.4);
    expect(VINTED_OFFER_VALIDITY_HOURS).toBe(24);
    expect(negotiationAutomation.parse({}).timing.offerValidityHours).toBe(24);
    expect(VINTED_LIMITS_DEFAULTS).toMatchObject({ maxCounterOffersPerConversation: 3, offerDurationHours: 24, minDelayBetweenMessagesSeconds: 60 });
  });
  it("chaque valeur dit d'où elle vient : Vinted (avec l'adresse de l'aide), concurrent, ou choix de Selio", () => {
    expect(VINTED_RULE_SOURCES.offerMaxDiscountRate).toMatchObject({ origin: "vinted", url: "https://www.vinted.fr/help/258" });
    expect(VINTED_RULE_SOURCES.favoriteNotification).toMatchObject({ origin: "vinted", url: "https://www.vinted.fr/help/267" });
    expect(VINTED_RULE_SOURCES.favoritesPerBuyer.origin).toBe("concurrent");
    expect(VINTED_RULE_SOURCES.offerValidityHours).toMatchObject({ origin: "selio", url: null });
    expect(VINTED_RULE_SOURCES.maxCounterOffersPerConversation.origin).toBe("selio");
  });
});

describe("plafond dur de 40 % sur les offres (vinted.fr/help/258)", () => {
  const item = { purchasePriceCents: 500, purchaseFeesCents: 0, listedPriceCents: 10_000, floorPriceCents: 1000 };
  it("avec une remise maximale réglée à 70 %, la politique ne descend jamais sous 60 % du prix affiché", () => {
    const rules = marginRules.parse({ minMarginRate: 0, minMarginCents: 0, maxDiscountRate: 0.7, counterStepRate: 0.5, maxRoundsPerCustomer: 10 });
    const r = evaluateOffer({ item, offerCents: 3000, rules, roundsSoFar: 3 });
    expect(r.decision).toBe("counter");
    expect(r.counterCents).toBe(6000);
    // Une offre à 55 % n'est jamais acceptée telle quelle.
    expect(evaluateOffer({ item, offerCents: 5500, rules, roundsSoFar: 0 }).decision).not.toBe("accept");
    // À 60 % pile, elle passe.
    expect(evaluateOffer({ item, offerCents: 6000, rules, roundsSoFar: 0 }).decision).toBe("accept");
  });
  it("propriété : aucune contre-offre ni acceptation sous 60 % du prix affiché, quels que soient réglages et offre", () => {
    fc.assert(fc.property(
      fc.integer({ min: 100, max: 100_000 }), fc.integer({ min: 1, max: 100_000 }), fc.double({ min: 0, max: 1, noNaN: true }), fc.integer({ min: 0, max: 8 }),
      (listed, offer, maxDiscountRate, rounds) => {
        const rules = marginRules.parse({ minMarginRate: 0, minMarginCents: 0, maxDiscountRate, counterStepRate: 0.2, maxRoundsPerCustomer: 10 });
        const r = evaluateOffer({ item: { purchasePriceCents: 0, purchaseFeesCents: 0, listedPriceCents: listed, floorPriceCents: 0 }, offerCents: offer, rules, roundsSoFar: rounds });
        const min = listed * (1 - VINTED_OFFER_MAX_DISCOUNT_RATE) - 1;
        if (r.decision === "counter") expect(r.counterCents!).toBeGreaterThanOrEqual(min);
        if (r.decision === "accept") expect(offer).toBeGreaterThanOrEqual(min);
      },
    ));
  });
  it("lot : même plafond, même avec une remise de lot réglée à 60 %", () => {
    const items = [{ ...item, listedPriceCents: 5000, floorPriceCents: 500 }, { ...item, listedPriceCents: 5000, floorPriceCents: 500 }];
    const rules = marginRules.parse({ minMarginRate: 0, minMarginCents: 0, maxDiscountRate: 0.2, counterStepRate: 0.9, maxRoundsPerCustomer: 10 });
    const r = evaluateBundleOffer({ items, offerCents: 3000, rules, bundlePolicy: { maxDiscountRate: 0.6, minItems: 2 }, roundsSoFar: 2 });
    expect(r.decision).toBe("counter");
    expect(r.counterCents!).toBeGreaterThanOrEqual(6000);
  });
});

describe("messages aux favoris", () => {
  const settings = automationSettings.parse({}).favorites;
  const base: FavoriteContext = { settings, seenAt: at("2026-11-28T10:00:00Z"), now: at("2026-11-28T10:00:00Z"), conversationExists: false, messagesToBuyerLast24h: 0, itemAvailable: true, listedPriceCents: 2000, floorPriceCents: null };

  it("offre : remise réglée, arrondie aux 50 centimes, jamais plus de 40 % ni sous le plancher", () => {
    expect(favoriteOfferCents(2000, 0.1)).toBe(1800);
    expect(favoriteOfferCents(2000, 0.5)).toBe(1200); // 40 % au plus
    expect(favoriteOfferCents(2000, 0.1, 1900)).toBe(1900); // plancher
    expect(favoriteOfferCents(2000, 0.1, 2000)).toBeNull(); // plus de remise possible
    expect(favoriteOfferCents(2000, 0)).toBeNull();
    expect(favoriteOfferCents(null, 0.1)).toBeNull();
    expect(favoriteOfferCents(1999, 0.4)).toBe(1200); // arrondi relevé à 60 % (1199,4 → 1200)
  });
  it("propriété : l'offre reste entre 60 % du prix affiché (et le plancher) et le prix affiché", () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 200_000 }), fc.double({ min: 0, max: 1, noNaN: true }), fc.option(fc.integer({ min: 0, max: 200_000 })), (listed, rate, floor) => {
      const o = favoriteOfferCents(listed, rate, floor);
      if (o === null) return;
      expect(o).toBeLessThan(listed);
      expect(o).toBeGreaterThanOrEqual(Math.ceil(listed * 0.6));
      if (floor !== null) expect(o).toBeGreaterThanOrEqual(floor);
    }));
  });
  it("écrit dès que le favori est vu, avec l'offre", () => {
    expect(decideFavoriteMessage(base)).toMatchObject({ send: true, code: "send", offerCents: 1800 });
  });
  it("jamais si une conversation existe déjà sur cet article avec cet acheteur", () => {
    expect(decideFavoriteMessage({ ...base, conversationExists: true })).toMatchObject({ send: false, code: "conversation_exists" });
  });
  it("2 messages au plus par acheteur sur 24 h ; 1 avec « une seule fois par acheteur »", () => {
    expect(decideFavoriteMessage({ ...base, messagesToBuyerLast24h: 1 }).send).toBe(true);
    expect(decideFavoriteMessage({ ...base, messagesToBuyerLast24h: 2 })).toMatchObject({ send: false, code: "buyer_limit" });
    const once = { ...settings, onlyOncePerBuyer: true };
    expect(decideFavoriteMessage({ ...base, settings: once, messagesToBuyerLast24h: 0, messagesToBuyerEver: 1 })).toMatchObject({ send: false, code: "buyer_limit" });
    expect(favoritesMaxPerBuyer(once)).toBe(1);
    expect(favoritesMaxPerBuyer({ onlyOncePerBuyer: false, maxMessagesPerBuyerPer24h: 9 })).toBe(FAVORITES_MAX_MESSAGES_PER_BUYER_PER_24H);
  });
  it("article vendu ou réglage coupé : rien ; délai réglé : attend", () => {
    expect(decideFavoriteMessage({ ...base, itemAvailable: false }).code).toBe("item_unavailable");
    expect(decideFavoriteMessage({ ...base, settings: { ...settings, enabled: false } }).code).toBe("disabled");
    const later = decideFavoriteMessage({ ...base, settings: { ...settings, delayMinutes: 20 } });
    expect(later).toMatchObject({ send: false, code: "wait", sendAt: "2026-11-28T10:20:00.000Z" });
  });
  it("cadence : 5 min par défaut, 3 au moins, doublée quand le rythme du compte est ajusté", () => {
    expect(favoritesCadenceMinutes(settings)).toBe(5);
    expect(favoritesCadenceMinutes({ cadenceMinutes: 1 })).toBe(3);
    expect(favoritesCadenceMinutes(settings, { factor: 2 })).toBe(10);
  });
});

describe("rythme ajusté automatiquement après un avertissement de Vinted", () => {
  const now = at("2026-11-28T12:00:00Z");
  const daysAgo = (d: number) => new Date(now.getTime() - d * DAY).toISOString();

  it("aucun signal : rythme normal", () => {
    expect(pacingCalibration([], now)).toEqual(PACING_DEFAULT);
  });
  it("un signal : délais doublés pendant 7 jours, puis retour au rythme normal", () => {
    const p = pacingCalibration([daysAgo(1)], now);
    expect(p).toMatchObject({ factor: 2, adjusted: true, lastSignalAt: daysAgo(1) });
    expect(p.until).toBe(new Date(now.getTime() + 6 * DAY).toISOString());
    expect(pacingCalibration([daysAgo(PACING_ADJUST_DAYS)], now)).toMatchObject({ factor: 1, adjusted: false, until: null });
  });
  it("deux signaux rapprochés : ×4 au plus ; puis un cran tous les 7 jours sans signal", () => {
    const signals = [daysAgo(3), daysAgo(2), daysAgo(1)];
    const p = pacingCalibration(signals, now);
    expect(p.factor).toBe(PACING_MAX_FACTOR);
    expect(p.nextStepAt).toBe(new Date(now.getTime() + 6 * DAY).toISOString());
    expect(p.until).toBe(new Date(now.getTime() + 13 * DAY).toISOString());
    expect(pacingCalibration(signals, new Date(now.getTime() + 7 * DAY)).factor).toBe(2);
    expect(pacingCalibration(signals, new Date(now.getTime() + 14 * DAY)).factor).toBe(1);
  });
  it("un signal pendant le retour progressif fait remonter le facteur", () => {
    expect(pacingCalibration([daysAgo(20), daysAgo(19), daysAgo(1)], now).factor).toBe(2);
    expect(pacingCalibration([daysAgo(10), daysAgo(9), daysAgo(1)], now).factor).toBe(4);
  });
  it("ignore les dates invalides ou futures ; ordre indifférent", () => {
    expect(pacingCalibration(["n'importe quoi", new Date(now.getTime() + DAY)], now).factor).toBe(1);
    expect(pacingCalibration([daysAgo(1), daysAgo(2)], now)).toEqual(pacingCalibration([daysAgo(2), daysAgo(1)], now));
  });
  it("propriété : facteur toujours 1, 2 ou 4 ; jamais un délai raccourci", () => {
    fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 120 }), { maxLength: 12 }), fc.integer({ min: 0, max: 3600 }), (days, base) => {
      const p = pacingCalibration(days.map((d) => daysAgo(d)), now);
      expect([1, 2, 4]).toContain(p.factor);
      expect(pacedDelay(base, p)).toBeGreaterThanOrEqual(base);
    }));
  });
  it("phrase de l'écran", () => {
    const p = pacingCalibration([daysAgo(1)], now);
    expect(pacingNotice(p, (iso) => iso.slice(0, 10))).toBe("Rythme ajusté automatiquement après un avertissement de Vinted (jusqu'au 2026-12-04)");
    expect(pacingNotice(PACING_DEFAULT, (iso) => iso)).toBeNull();
  });
});
