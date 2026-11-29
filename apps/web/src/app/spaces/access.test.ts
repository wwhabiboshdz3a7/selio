import { describe, expect, it } from "vitest";
import { FILIALE_IDS, LEGACY_SERVER_CAPABILITIES, PLAN_QUOTAS, quotasForPlan, type ServerCapabilities } from "@selio/contracts";
import { FILIALE_ACCESS_RULES, LOCKED_MESSAGE, accessSummary, filialeAccess, hubLayout } from "./access";
import { SPACES } from "./spaces";

const DEMO_CAPS: ServerCapabilities = { ...LEGACY_SERVER_CAPABILITIES, demo: true };

describe("accès aux filiales selon l'offre", () => {
  it("tableau par offre : accès de base 2/5, Starter 3/5, Pro et Agence 5/5", () => {
    const table = Object.fromEntries((["free", "starter", "pro", "agence"] as const).map((plan) => [plan, filialeAccess(plan, PLAN_QUOTAS[plan], LEGACY_SERVER_CAPABILITIES).accessible]));
    expect(table).toEqual({
      free: ["selio", "generateur"],
      starter: ["selio", "bot", "generateur"],
      pro: ["selio", "studio", "track", "bot", "generateur"],
      agence: ["selio", "studio", "track", "bot", "generateur"],
    });
    const starter = filialeAccess("starter", quotasForPlan("starter"), null);
    expect(starter.locked).toEqual(["studio", "track"]);
    expect(starter.total).toBe(5);
    expect(accessSummary(starter)).toBe("Vous avez accès à 3 filiales sur 5");
    expect(accessSummary({ accessible: ["selio"], total: 5 })).toBe("Vous avez accès à 1 filiale sur 5");
  });

  it("lit les quotas réels de l'abonnement (devis sur mesure) plutôt que le nom du plan", () => {
    // Starter avec Studio ouvert sur devis : Studio actif, Track toujours verrouillé.
    const custom = filialeAccess("starter", { ...quotasForPlan("starter"), studioListingsPerMonth: 15 }, null);
    expect(custom.filiales.studio.accessible).toBe(true);
    expect(custom.filiales.track.accessible).toBe(false);
    // Pro sans quota Track (ancien JSON complété à 0) : Track verrouillé.
    expect(filialeAccess("pro", { ...quotasForPlan("pro"), trackFiltersFollowed: 0 }, null).filiales.track.accessible).toBe(false);
  });

  it("essai et bêta : le plan Pro ; plan inconnu ou absent : accès de base ; quotas absents : ceux du plan", () => {
    expect(filialeAccess("pro", null, null).accessible).toHaveLength(5);
    expect(filialeAccess("inconnu", null, null).accessible).toEqual(["selio", "generateur"]);
    expect(filialeAccess(undefined, undefined, undefined).plan).toBe("free");
  });

  it("les capacités disent ce qui est branché en réel, sans changer l'accès", () => {
    const off = filialeAccess("pro", null, LEGACY_SERVER_CAPABILITIES);
    expect(off.accessible).toHaveLength(5);
    expect(off.filiales.track.live).toBe(false);
    expect(off.filiales.bot.live).toBe(false);
    expect(off.filiales.selio.live).toBe(true);
    const live = filialeAccess("pro", null, { ...LEGACY_SERVER_CAPABILITIES, trackLive: true, radarLive: true });
    expect(live.filiales.track.live && live.filiales.bot.live).toBe(true);
    expect(FILIALE_IDS.every((id) => filialeAccess("free", null, DEMO_CAPS).filiales[id].live)).toBe(true);
    expect(filialeAccess("pro", null, null).filiales.selio.live).toBe(false);
  });

  it("une règle par filiale, au même endroit, et un message neutre sans prix", () => {
    expect(Object.keys(FILIALE_ACCESS_RULES)).toEqual(SPACES.map((s) => s.id));
    expect(LOCKED_MESSAGE).toBe("Disponible avec une offre supérieure — bientôt");
    expect(LOCKED_MESSAGE).not.toMatch(/€|\d/);
  });

  it("hub : « − » masque une filiale accessible sans la verrouiller ; une filiale verrouillée reste au cadenas", () => {
    const pro = filialeAccess("pro", null, null);
    expect(hubLayout(pro, null)).toEqual({ shown: ["selio", "studio", "track", "bot", "generateur"], hidden: [], locked: [] });
    expect(hubLayout(pro, ["track", "generateur"])).toEqual({ shown: ["selio", "studio", "bot"], hidden: ["track", "generateur"], locked: [] });
    // Retirée puis verrouillée (changement d'offre) : au cadenas, plus parmi les retirées.
    const starter = filialeAccess("starter", null, null);
    expect(hubLayout(starter, ["track", "bot"])).toEqual({ shown: ["selio", "generateur"], hidden: ["bot"], locked: ["studio", "track"] });
  });
});
