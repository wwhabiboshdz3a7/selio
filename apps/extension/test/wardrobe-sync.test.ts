import { describe, expect, it } from "vitest";
import { fetchWardrobe, parseWardrobePage, priceToCents } from "../src/content/wardrobe-sync";

const ORIGIN = "https://www.vinted.fr";
const item = (id: number, extra: Record<string, unknown> = {}) => ({
  id, title: `Article ${id}`, price: { amount: "12.5", currency_code: "EUR" }, url: `https://www.vinted.fr/items/${id}-article?ref=x`,
  photos: [{ url: `https://images1.vinted.net/t/${id}/f800.jpg`, full_size_url: `https://images1.vinted.net/t/${id}/full.jpg` }], ...extra,
});

describe("dressing complet", () => {
  it("prix lus sous toutes les formes de Vinted", () => {
    expect(priceToCents("12.0")).toBe(1200);
    expect(priceToCents(9)).toBe(900);
    expect(priceToCents({ amount: "7,5" })).toBe(750);
    expect(priceToCents("gratuit")).toBeNull();
  });

  it("une page : annonces en vente avec photos, vendues et brouillons ignorés, liens nettoyés", () => {
    const page = parseWardrobePage({ items: [item(1), item(2, { is_closed: true }), item(3, { is_draft: true }), { id: "x" }, item(4, { url: "javascript:alert(1)", photos: [{ url: "http://insecure.invalid/a.jpg" }] })], pagination: { total_pages: 1, total_entries: 4 } }, ORIGIN);
    expect(page.items.map((i) => i.externalRef)).toEqual(["1", "4"]);
    expect(page.items[0]).toEqual({ externalRef: "1", url: "https://www.vinted.fr/items/1-article", title: "Article 1", priceCents: 1250, photoUrls: ["https://images1.vinted.net/t/1/full.jpg"] });
    expect(page.items[1]).toMatchObject({ url: "https://www.vinted.fr/items/4", photoUrls: [] });
    expect(page.totalEntries).toBe(4);
  });

  it("toutes les pages, avec une pause entre chaque ; Vinted muet dès la première page : null", async () => {
    const asked: string[] = [];
    const waits: number[] = [];
    const pages: Record<number, unknown> = {
      1: { items: Array.from({ length: 96 }, (_, i) => item(i + 1)), pagination: { total_pages: 2, total_entries: 130 } },
      2: { items: Array.from({ length: 34 }, (_, i) => item(i + 97)), pagination: { total_pages: 2, total_entries: 130 } },
    };
    const got = await fetchWardrobe("123", ORIGIN, {
      fetch: async (url) => { asked.push(url); const p = Number(/page=(\d+)/.exec(url)![1]); return { ok: true, status: 200, json: async () => pages[p] }; },
      wait: async (ms) => { waits.push(ms); },
    });
    expect(got?.items).toHaveLength(130);
    expect(got?.total).toBe(130);
    expect(asked[0]).toBe("https://www.vinted.fr/api/v2/wardrobe/123/items?page=1&per_page=96&order=relevance");
    expect(asked).toHaveLength(2);
    expect(waits).toEqual([1200]);
    expect(await fetchWardrobe("123", ORIGIN, { fetch: async () => ({ ok: false, status: 403, json: async () => null }), wait: async () => {} })).toBeNull();
  });
});
