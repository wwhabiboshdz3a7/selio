import { describe, expect, it } from "vitest";
import type { CloudAction } from "@selio/contracts";
import { clockAt, cloudLiveStatus, cloudWeek, type CloudLiveInput } from "./live";

// 14 h 10 à Paris en hiver (UTC+1).
const AFTERNOON = new Date("2026-12-08T13:10:00Z");
const base: CloudLiveInput = {
  now: AFTERNOON, serverEnabled: true, available: true, unavailableReason: "", globalPaused: false, consentOk: true,
  accounts: [{ status: "active", hasSession: true, lastActionAt: "2026-12-08T12:58:00Z", vintedPaused: false }],
  activeHours: { startHour: 8, endHour: 23 },
};

describe("Selio Cloud en direct", () => {
  it("heure de Paris, été comme hiver", () => {
    expect(clockAt(AFTERNOON)).toEqual({ hour: 14, minute: 10 });
    expect(clockAt(new Date("2026-07-08T13:10:00Z"))).toEqual({ hour: 15, minute: 10 });
  });

  it("en service : comptes actifs, dernière action, heure de fin", () => {
    expect(cloudLiveStatus(base)).toEqual({ tone: "ok", title: "En service", detail: "1 compte actif · dernière action il y a 12 min · jusqu'à 23 h ce soir" });
    const two = cloudLiveStatus({ ...base, accounts: [...base.accounts, { status: "active", hasSession: true, lastActionAt: null, vintedPaused: false }, { status: "paused", hasSession: true, lastActionAt: null, vintedPaused: true }] });
    expect(two.detail).toBe("2 comptes actifs · dernière action il y a 12 min · jusqu'à 23 h ce soir · 1 compte en pause après un signal de Vinted");
  });

  it("au repos la nuit, avec l'heure et le délai de reprise", () => {
    const night = cloudLiveStatus({ ...base, now: new Date("2026-12-08T01:45:00Z") });
    expect(night.tone).toBe("rest");
    expect(night.detail).toMatch(/^Reprise à 8 h \(dans 5 h 15\)/);
    const late = cloudLiveStatus({ ...base, now: new Date("2026-12-08T22:30:00Z") });
    expect(late.detail).toMatch(/^Reprise à 8 h \(dans 8 h 30\)/);
  });

  it("ce qui bloque passe avant tout, dans l'ordre : serveur, offre, pause, accord, compte", () => {
    expect(cloudLiveStatus({ ...base, serverEnabled: false }).tone).toBe("off");
    expect(cloudLiveStatus({ ...base, available: false, unavailableReason: "Pas avec l'offre Pro." })).toMatchObject({ tone: "off", detail: "Pas avec l'offre Pro." });
    expect(cloudLiveStatus({ ...base, globalPaused: true }).tone).toBe("paused");
    expect(cloudLiveStatus({ ...base, consentOk: false })).toMatchObject({ tone: "todo", link: { to: "/cloud/accord" } });
    expect(cloudLiveStatus({ ...base, accounts: [{ status: "active", hasSession: false, lastActionAt: null, vintedPaused: false }] })).toMatchObject({ tone: "todo", link: { to: "/cloud/comptes" } });
  });
});

describe("la semaine du Cloud", () => {
  const act = (id: string, kind: CloudAction["kind"], status: CloudAction["status"], createdAt: string) =>
    ({ id, orgId: "o", accountId: "a", source: "cloud", connectionId: null, kind, level: "light", status, detail: {}, jobId: null, startedAt: null, finishedAt: null, createdAt }) as CloudAction;

  it("compte par jour et par type ; lectures de la messagerie, actions trop anciennes et doublons écartés", () => {
    const w = cloudWeek([
      act("1", "reply", "done", "2026-12-08T09:00:00Z"),
      act("1", "reply", "done", "2026-12-08T09:00:00Z"),
      act("2", "follow_up", "done", "2026-12-07T18:00:00Z"),
      act("3", "reply", "failed", "2026-12-07T19:00:00Z"),
      act("4", "hide_listing", "done", "2026-12-03T10:00:00Z"),
      act("5", "sync_inbox", "done", "2026-12-08T10:00:00Z"),
      act("6", "reply", "skipped", "2026-12-08T11:00:00Z"),
      act("7", "reply", "done", "2026-11-20T10:00:00Z"),
      // 23 h 30 à Paris le 7 décembre : compté le 8 (UTC+1).
      act("8", "reply", "done", "2026-12-07T23:30:00Z"),
    ], AFTERNOON);
    expect(w.days).toHaveLength(7);
    expect(w.days.at(-1)).toMatchObject({ label: "auj.", done: 2, problems: 0 });
    expect(w.days.at(-2)).toMatchObject({ done: 1, problems: 1 });
    expect({ replies: w.replies, followUps: w.followUps, hidden: w.hidden, problems: w.problems }).toEqual({ replies: 2, followUps: 1, hidden: 1, problems: 1 });
  });
});
