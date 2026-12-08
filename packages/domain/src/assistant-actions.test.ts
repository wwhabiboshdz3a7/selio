import { describe, expect, it } from "vitest";
import { figuresAnswer, parseAssistantAction, radarPrefillFromParams, radarPrefillPath, studioPrefillFromParams, studioPrefillPath } from "./assistant-actions";

const q = (path: string) => new URLSearchParams(path.split("?")[1] ?? "");
const filled = (text: string) => Object.fromEntries((parseAssistantAction(text)?.filled ?? []).map((f) => [f.label, f.value]));

describe("actions directes de l'assistant", () => {
  it("« je veux vendre un article » ouvre Studio tout de suite", () => {
    const a = parseAssistantAction("Je veux vendre un article")!;
    expect(a).toMatchObject({ kind: "sell", path: "/studio", go: true, label: "Selio Studio" });
    for (const t of ["je voudrais vendre quelque chose", "mettre en vente un pull", "Créer une annonce", "je veux vendre sur Vinted", "vendre mes vêtements en masse"]) {
      expect(parseAssistantAction(t)?.kind, t).toBe("sell");
    }
  });

  it("vendre : marque, taille, type, état et prix compris, puis pré-remplis dans l'adresse de Studio", () => {
    const a = parseAssistantAction("je veux vendre ma veste Levi's taille M en très bon état, achetée 10 € et à vendre 35 €")!;
    expect(filled("je veux vendre ma veste Levi's taille M en très bon état, achetée 10 € et à vendre 35 €")).toEqual({ Type: "Veste", Marque: "Levi's", Taille: "M", "État": "très bon état", "Prix d'achat": "10 €", "Prix souhaité": "35 €" });
    const p = studioPrefillFromParams(q(a.path))!;
    expect(p).toMatchObject({ brand: "Levi's", size: "M", kind: "outerwear", purchasePriceCents: 1000, salePriceCents: 3500 });
    expect(p.notes).toContain("très bon état");
    expect(filled("vends mon jean levis W30 L32")).toMatchObject({ Type: "Jean", Marque: "Levi's", Taille: "W30 L32" });
    expect(filled("je vends des baskets Nike pointure 42,5")).toMatchObject({ Type: "Baskets", Marque: "Nike", Taille: "42,5" });
    expect(filled("vendre une robe Sézane taille 38 neuve avec étiquette")).toMatchObject({ Type: "Robe", Marque: "Sézane", Taille: "38", "État": "neuf avec étiquette" });
    expect(filled("je veux vendre un pull The North Face")).toMatchObject({ Marque: "The North Face" });
    expect(filled("vendre un manteau pour enfant taille 10 ans")).toMatchObject({ Taille: "10 ans" });
  });

  it("chercher : nouvelle recherche de Selio Bot pré-remplie (marque, mots-clés, taille, prix max, public)", () => {
    const a = parseAssistantAction("Trouve-moi des Levi's 501 W30 à moins de 25 €")!;
    expect(a).toMatchObject({ kind: "find", go: true });
    expect(radarPrefillFromParams(q(a.path))).toEqual({ name: "Levi's · 501 · W30", brand: "Levi's", keywords: ["501"], sizes: ["W30"], maxPriceCents: 2500, category: undefined });
    const b = parseAssistantAction("je cherche une doudoune moncler femme taille S max 120 euros")!;
    expect(radarPrefillFromParams(q(b.path))).toMatchObject({ brand: "Moncler", keywords: ["doudoune"], sizes: ["S"], maxPriceCents: 12_000, category: "women" });
    const c = parseAssistantAction("cherche moi des air max taille 42 pas plus de 60€")!;
    expect(radarPrefillFromParams(q(c.path))).toMatchObject({ keywords: ["air max"], sizes: ["42"], maxPriceCents: 6000 });
    // Rien de précis : Selio Bot, sans formulaire vide.
    expect(parseAssistantAction("je cherche des bonnes affaires")).toMatchObject({ kind: "find", path: "/bot" });
  });

  it("chercher pour revendre reste une recherche ; « je cherche à vendre » est une vente", () => {
    expect(parseAssistantAction("je cherche des Levi's 501 pour les revendre")?.kind).toBe("find");
    expect(parseAssistantAction("je cherche à vendre ma veste")?.kind).toBe("sell");
  });

  it("messages, colis, republication : la bonne page, avec le bon filtre", () => {
    expect(parseAssistantAction("répondre à mes messages")).toMatchObject({ kind: "messages", path: "/app/messages?f=unread", go: true });
    expect(parseAssistantAction("mes colis à envoyer")).toMatchObject({ kind: "ship", path: "/app/orders?status=paid" });
    expect(parseAssistantAction("mes ventes à envoyer")?.kind).toBe("ship");
    expect(parseAssistantAction("republier mes jeans")).toMatchObject({ kind: "republish", path: "/app/gestion-stock", filled: [{ label: "Type d'article", value: "Jeans" }] });
    expect(parseAssistantAction("booster mes annonces")?.kind).toBe("republish");
  });

  it("chiffres : une réponse sur place, sur la bonne période", () => {
    expect(parseAssistantAction("Combien j'ai vendu ce mois-ci ?")).toMatchObject({ kind: "figures", go: false, figures: "month" });
    expect(parseAssistantAction("combien j'ai gagné le mois dernier")?.figures).toBe("last_month");
    expect(parseAssistantAction("mon chiffre d'affaires cette semaine")?.figures).toBe("7d");
    expect(parseAssistantAction("mes bénéfices depuis janvier")?.figures).toBe("ytd");
  });

  it("pause : jamais faite seule, un bouton à confirmer", () => {
    expect(parseAssistantAction("mets tout en pause")).toMatchObject({ kind: "pause", go: false });
    expect(parseAssistantAction("arrête le bot")?.kind).toBe("pause");
  });

  it("une question reste une question : l'aide répond, rien ne s'ouvre seul", () => {
    for (const t of ["Comment vendre plus vite ?", "comment créer une annonce ?", "pourquoi je ne vends rien", "est-ce que Selio peut vendre à ma place ?", "quand republier une annonce ?", "comment répondre à mes messages automatiquement ?", "je veux vendre plus", "vendre mieux mes jeans", "je cherche le menu des réglages", "bonjour", "merci"]) {
      expect(parseAssistantAction(t), t).toBeNull();
    }
  });

  it("adresses de pré-remplissage : aller-retour fidèle, valeurs bornées et types inconnus ignorés", () => {
    const studio = { brand: "Levi's", size: "W30 L32", kind: "bottom" as const, notes: "Jean. État : bon état", purchasePriceCents: 800, salePriceCents: 2900 };
    expect(studioPrefillFromParams(q(studioPrefillPath(studio)))).toEqual(studio);
    expect(studioPrefillPath({})).toBe("/studio");
    expect(studioPrefillFromParams(new URLSearchParams("depot=abc"))).toBeNull();
    const hostile = studioPrefillFromParams(new URLSearchParams({ marque: "x".repeat(500), type: "fusée", achat: "-5", prix: "12abc", notes: "a\u0000b" }))!;
    expect(hostile).toEqual({ brand: "x".repeat(80), notes: "a b" });
    const radar = { name: "Nike · air max", brand: "Nike", category: "shoes" as const, keywords: ["air max"], sizes: ["42"], maxPriceCents: 6000 };
    expect(radarPrefillFromParams(q(radarPrefillPath(radar)))).toEqual(radar);
    expect(radarPrefillFromParams(new URLSearchParams("brand=Nike"))).toBeNull();
    expect(radarPrefillFromParams(new URLSearchParams("nouvelle=1&category=fusée"))?.category).toBeUndefined();
  });

  it("réponse chiffrée : ventes, montants, évolution ; montants masqués sans accès aux finances", () => {
    const base = { periodLabel: "décembre 2026", orderCount: 12, revenueCents: 38_400, marginCents: 16_200, marginRate: 0.42, previousRevenueCents: 32_000, toShip: 3 };
    expect(figuresAnswer({ ...base, seesFinances: true })).toBe("Décembre 2026 : 12 ventes.\n\nChiffre d'affaires : 384 €. Bénéfice : 162 € (42 % du chiffre d'affaires).\n\n+20 % par rapport à la période précédente.\n\n3 commandes à traiter (en attente ou à envoyer).");
    const masked = figuresAnswer({ ...base, seesFinances: false });
    expect(masked).not.toMatch(/384|162/);
    expect(masked).toMatch(/accès aux finances/);
    expect(figuresAnswer({ ...base, orderCount: 0, revenueCents: 0, marginCents: 0, toShip: 0, seesFinances: true })).toBe("Décembre 2026 : aucune vente.");
  });
});

describe("aide : actions directes et raccourcis", async () => {
  const { searchHelp } = await import("./help");
  it("les fiches se trouvent par leurs mots", () => {
    expect(searchHelp("raccourcis clavier ctrl k")[0]?.entry.id).toBe("raccourcis-clavier");
    expect(searchHelp("glisser des photos depuis le finder")[0]?.entry.id).toBe("raccourcis-clavier");
    expect(searchHelp("l'assistant peut il ouvrir la page déjà remplie")[0]?.entry.id).toBe("assistant-actions");
  });
});
