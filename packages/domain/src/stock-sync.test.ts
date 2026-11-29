import { describe, expect, it } from "vitest";
import { canReactivateListing, etsyListingId, needsDispatch, planRemoval, planSaleSync, vintedItemUrl, type RemovalEnv, type SyncListing } from "./stock-sync";

const L = (id: string, channel: SyncListing["channel"], status: SyncListing["status"] = "active", extra: Partial<SyncListing> = {}): SyncListing => ({
  id, channel, connectionId: `c-${channel}`, status, url: null, externalRef: null, removalState: null, removalMode: null, ...extra,
});

const env = (over: Partial<RemovalEnv> = {}): RemovalEnv => ({
  heavyActionsEnabled: false,
  cloudAccountFor: () => ({ status: "active", allowsHeavy: true }),
  etsyReady: () => true,
  isSimulated: () => false,
  ...over,
});

describe("planSaleSync — vente sur une plateforme", () => {
  const listings = [L("v", "vinted"), L("e", "etsy"), L("lbc", "leboncoin")];

  it("vendu sur Vinted : Etsy et Leboncoin passent « à retirer »", () => {
    const p = planSaleSync(listings, { connectionId: "c-vinted" });
    expect(p).toEqual({ soldListingId: "v", soldChannel: "vinted", toRemove: ["e", "lbc"], doubleSale: false });
  });

  it("l'annonce précise prime sur le compte et la plateforme", () => {
    expect(planSaleSync(listings, { listingId: "e", connectionId: "c-vinted" }).soldListingId).toBe("e");
  });

  it("« Vendu sur Leboncoin » sans annonce liée au compte : la plateforme suffit", () => {
    const p = planSaleSync(listings, { channel: "leboncoin" });
    expect(p.soldListingId).toBe("lbc");
    expect(p.toRemove).toEqual(["v", "e"]);
  });

  it("vente sans annonce reconnue : toutes les annonces en ligne sont à retirer", () => {
    const p = planSaleSync(listings, { channel: "ebay" });
    expect(p).toMatchObject({ soldListingId: null, soldChannel: "ebay", toRemove: ["v", "e", "lbc"] });
  });

  it("idempotent : rejouer la même vente après application ne retire rien de plus", () => {
    const after = [L("v", "vinted", "sold"), L("e", "etsy", "pending_removal"), L("lbc", "leboncoin", "pending_removal")];
    expect(planSaleSync(after, { connectionId: "c-vinted" })).toEqual({ soldListingId: "v", soldChannel: "vinted", toRemove: [], doubleSale: false });
  });

  it("ne touche jamais une annonce retirée, vendue ou déjà à retirer, et ne remet rien en ligne", () => {
    const mixed = [L("v", "vinted"), L("e", "etsy", "removed"), L("lbc", "leboncoin", "pending_removal"), L("eb", "ebay", "sold")];
    const p = planSaleSync(mixed, { listingId: "v" });
    expect(p.toRemove).toEqual([]);
  });

  it("vente en double : l'annonce était déjà à retirer (vendue ailleurs)", () => {
    const after = [L("v", "vinted", "sold"), L("e", "etsy", "pending_removal")];
    const p = planSaleSync(after, { listingId: "e" });
    expect(p.doubleSale).toBe(true);
    expect(p.toRemove).toEqual([]);
  });
});

describe("planRemoval — comment retirer, canal par canal", () => {
  const vinted = L("v", "vinted", "pending_removal", { url: "https://www.vinted.fr/items/123456-veste" });

  it("Vinted : actions lourdes fermées → la demande ATTEND, raison claire", () => {
    expect(planRemoval(vinted, env())).toEqual({ mode: "cloud", state: "waiting", reason: "heavy_disabled", action: "none" });
  });

  it("Vinted : actions lourdes ouvertes et compte qui les autorise → tâche Cloud", () => {
    expect(planRemoval(vinted, env({ heavyActionsEnabled: true }))).toEqual({ mode: "cloud", state: "queued", reason: null, action: "enqueue_cloud" });
  });

  it("Vinted : compte Cloud limité aux actions légères → attente", () => {
    expect(planRemoval(vinted, env({ heavyActionsEnabled: true, cloudAccountFor: () => ({ status: "active", allowsHeavy: false }) })).reason).toBe("level_not_allowed");
  });

  it("Vinted : Cloud en pause → attente ; Cloud absent → manuel", () => {
    expect(planRemoval(vinted, env({ heavyActionsEnabled: true, cloudAccountFor: () => ({ status: "paused", allowsHeavy: true }) }))).toMatchObject({ state: "waiting", reason: "cloud_not_active" });
    expect(planRemoval(vinted, env({ cloudAccountFor: () => null }))).toEqual({ mode: "manual", state: "manual", reason: "no_cloud_account", action: "none" });
  });

  it("Vinted : sans lien d'annonce Vinted valide → manuel", () => {
    expect(planRemoval({ ...vinted, url: "https://evil.example/items/1" }, env({ heavyActionsEnabled: true })).reason).toBe("no_url");
  });

  it("Etsy : API reliée et numéro d'annonce connu → appel de l'API officielle", () => {
    expect(planRemoval(L("e", "etsy", "pending_removal", { externalRef: "987654" }), env())).toEqual({ mode: "api", state: "queued", reason: null, action: "call_api" });
  });

  it("Etsy : non relié → manuel ; numéro inconnu → manuel", () => {
    expect(planRemoval(L("e", "etsy", "pending_removal", { externalRef: "1" }), env({ etsyReady: () => false })).reason).toBe("etsy_not_configured");
    expect(planRemoval(L("e", "etsy", "pending_removal"), env()).reason).toBe("etsy_no_listing_id");
  });

  it("Leboncoin, Vestiaire Collective, eBay : toujours manuel", () => {
    for (const c of ["leboncoin", "vestiaire", "ebay"] as const) expect(planRemoval(L("x", c, "pending_removal"), env({ heavyActionsEnabled: true }))).toEqual({ mode: "manual", state: "manual", reason: "manual_channel", action: "none" });
  });

  it("simulateur : jamais présenté comme un retrait réel", () => {
    expect(planRemoval(vinted, env({ isSimulated: () => true }))).toMatchObject({ state: "done", reason: "simulated", action: "none" });
  });
});

describe("outils", () => {
  it("vintedItemUrl : https, domaine Vinted officiel, page d'article", () => {
    expect(vintedItemUrl("https://www.vinted.fr/items/42-robe?ref=x")).toBe("https://www.vinted.fr/items/42-robe");
    expect(vintedItemUrl("http://www.vinted.fr/items/42")).toBeNull();
    expect(vintedItemUrl("https://www.vinted.fr/inbox/42")).toBeNull();
    expect(vintedItemUrl("https://vinted.fr.evil.com/items/42")).toBeNull();
  });

  it("etsyListingId : référence ou adresse etsy.com/listing/<n>", () => {
    expect(etsyListingId({ externalRef: "123", url: null })).toBe("123");
    expect(etsyListingId({ externalRef: null, url: "https://www.etsy.com/fr/listing/4455/veste" })).toBe("4455");
    expect(etsyListingId({ externalRef: null, url: "https://etsy.example/listing/4455" })).toBeNull();
  });

  it("needsDispatch : seulement les annonces en attente (jamais une tâche Cloud déjà en file)", () => {
    expect(needsDispatch({ status: "pending_removal", removalState: "waiting", removalMode: "cloud" })).toBe(true);
    expect(needsDispatch({ status: "pending_removal", removalState: "queued", removalMode: "api" })).toBe(true);
    expect(needsDispatch({ status: "pending_removal", removalState: "queued", removalMode: "cloud" })).toBe(false);
    expect(needsDispatch({ status: "pending_removal", removalState: "manual", removalMode: "manual" })).toBe(false);
    expect(needsDispatch({ status: "active", removalState: null, removalMode: null })).toBe(false);
  });

  it("canReactivateListing : jamais pour un article vendu", () => {
    expect(canReactivateListing("sold")).toBe(false);
    expect(canReactivateListing("listed")).toBe(true);
  });
});
