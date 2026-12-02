import { describe, expect, it } from "vitest";
import type { ActivityEntry } from "@selio/contracts";
import { teamActivity } from "./team-activity";

const e = (verb: ActivityEntry["verb"], userId: string | null, automatic = false, at = "2026-12-01T10:00:00.000Z"): ActivityEntry => ({ id: Math.random().toString(36), at, category: "stock", verb, actor: { kind: automatic ? "selio" : "member", userId, name: "x" }, automatic, status: "done", summary: "", link: null, itemId: null, itemTitle: null, counterpart: null, priceCents: null, purchaseCents: null });

describe("activité de l'équipe", () => {
  it("compte par membre, sans les actions automatiques, le plus actif d'abord", () => {
    const rows = teamActivity([
      e("item.photos_added", "u2"), e("item.photos_added", "u2"), e("studio.listing_written", "u2", false, "2026-12-02T09:00:00.000Z"),
      e("message.sent", "u1"), e("message.sent", null, true), e("message.sent", "u1", true),
    ], [{ userId: "u1", name: "Ibrahim" }, { userId: "u2", name: "Elias" }, { userId: "u3", name: "Sarah" }]);
    expect(rows.map((r) => r.name)).toEqual(["Elias", "Ibrahim", "Sarah"]);
    expect(rows[0]).toMatchObject({ total: 3, counts: { photos: 2, studio: 1 }, lastAt: "2026-12-02T09:00:00.000Z" });
    expect(rows[1]!.counts.messages).toBe(1);
    expect(rows[2]!.total).toBe(0);
  });
});
