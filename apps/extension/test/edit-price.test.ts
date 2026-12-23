import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { autoTargetAllowed, autoTick, type AutoDeps } from "../src/background/auto";
import { editPrice, priceText, type AutoEnv } from "../src/content/auto";
import type { ToContent } from "../src/shared/messages";

/**
 * Changement de prix d'une annonce par l'extension (1er décembre 2026), sur une page « Modifier l'annonce »
 * SYNTHÉTIQUE (la structure réelle de Vinted reste à vérifier) : prix tapé, « Enregistrer » cliqué, réussite quand
 * la page revient à l'annonce ; jamais d'action hors d'une page de modification ; signal de Vinted : arrêt.
 */
const EDIT_URL = "https://www.vinted.fr/items/123456/edit";
const EDIT_PAGE = `<!doctype html><html><head><title>Modifier l'annonce | Vinted</title></head><body>
  <form id="f"><input data-testid="price-input--input" name="price" value="25,00" />
  <button type="submit" data-testid="upload-form-save-button">Enregistrer</button></form></body></html>`;

function page(url: string, html: string): { win: Window; env: AutoEnv } {
  const win = new Window({ url });
  // Jamais de réseau en test : le vrai site n'est pas contacté.
  (win as unknown as { fetch: unknown }).fetch = async () => { throw new Error("hors ligne"); };
  win.document.write(html);
  let t = 0;
  const env: AutoEnv = { doc: win.document as unknown as Document, url: () => win.location.href, wait: async (ms) => { t += ms; await new Promise((r) => setTimeout(r, 0)); }, now: () => t };
  return { win, env };
}

describe("changement de prix : page de modification de l'annonce", () => {
  it("format du prix selon le champ", () => {
    expect(priceText(2250, "25,00")).toBe("22,50");
    expect(priceText(2200, "25.00")).toBe("22");
    expect(priceText(1999, "")).toBe("19,99");
  });

  it("prix tapé, « Enregistrer » cliqué, réussi quand la page revient à l'annonce", async () => {
    const { win, env } = page(EDIT_URL, EDIT_PAGE);
    const typed: string[] = [];
    win.document.querySelector("form")!.addEventListener("submit", (e) => {
      e.preventDefault();
      typed.push((win.document.querySelector("input") as unknown as HTMLInputElement).value);
      win.happyDOM.setURL("https://www.vinted.fr/items/123456-jean-levis");
      win.document.body.innerHTML = "<h1>Jean Levi's</h1>";
    });
    expect(await editPrice(env, 2250)).toEqual({ ok: true, code: "ok" });
    expect(typed).toEqual(["22,50"]);
  });

  it("page sans champ de prix, adresse qui n'est pas une modification, CAPTCHA : rien n'est cliqué", async () => {
    expect(await editPrice(page(EDIT_URL, "<html><body><p>Rien</p></body></html>").env, 2000)).toMatchObject({ ok: false, code: "selector_missing", sideEffects: "none" });
    expect(await editPrice(page("https://www.vinted.fr/items/123456", EDIT_PAGE).env, 2000)).toMatchObject({ ok: false, code: "selector_missing", sideEffects: "none" });
    expect(await editPrice(page(EDIT_URL, `<html><body><iframe src="https://geo.captcha-delivery.com/captcha/?x=1"></iframe></body></html>`).env, 2000)).toMatchObject({ ok: false, code: "captcha" });
  });

  it("clic sans retour à l'annonce : délai dépassé, effets inconnus (jamais refait)", async () => {
    const { win, env } = page(EDIT_URL, EDIT_PAGE);
    win.document.querySelector("form")!.addEventListener("submit", (e) => e.preventDefault());
    expect(await editPrice(env, 2000, 3000)).toMatchObject({ ok: false, code: "timeout", sideEffects: "unknown" });
  });
});

describe("service worker : changement de prix décidé par le serveur", () => {
  const JOB = "11111111-1111-4111-8111-111111111111";
  const MEMBER = { memberId: "42", handle: "vendeuse_lea" };
  function fakeDeps(next: unknown, answer: unknown) {
    const calls = { opened: [] as string[], asked: [] as ToContent[], reports: [] as unknown[], closed: [] as number[] };
    const deps: AutoDeps = {
      deviceId: "navigateur0123456789abcdef",
      async api<T>(_m: "GET" | "POST", path: string, body?: unknown) { if (path.startsWith("/api/ext/auto/report")) calls.reports.push(body); return (path.startsWith("/api/ext/auto/next") ? next : { status: "recorded" }) as T; },
      async openTab(url) { calls.opened.push(url); return 7; },
      async navigate() { return true; },
      async ask<T>(_t: number, msg: ToContent) { calls.asked.push(msg); return answer as T; },
      async closeTab(tab) { calls.closed.push(tab); },
      schedule() {},
      now: () => 1000,
    };
    return { deps, calls };
  }

  it("onglet sur la page de modification, prix transmis, compte rendu, onglet refermé", async () => {
    const { deps, calls } = fakeDeps({ action: "edit_price", jobId: JOB, editUrl: EDIT_URL, priceCents: 2250, member: MEMBER, retryInMinutes: 3 }, { ok: true, code: "ok" });
    expect(await autoTick(deps)).toEqual({ kind: "edit_price", code: "ok" });
    expect(calls.opened).toEqual([EDIT_URL]);
    expect(calls.asked).toEqual([{ type: "autoEditPrice", priceCents: 2250, member: MEMBER }]);
    expect(calls.reports[0]).toMatchObject({ jobId: JOB, code: "ok" });
    expect(calls.closed).toEqual([7]);
  });

  it("seules les pages de modification d'annonce Vinted sont ouvertes", () => {
    expect(autoTargetAllowed(EDIT_URL, "edit")).toBe(true);
    expect(autoTargetAllowed("https://www.vinted.fr/items/123456", "edit")).toBe(false);
    expect(autoTargetAllowed("https://evil.example.com/items/1/edit", "edit")).toBe(false);
  });
});
