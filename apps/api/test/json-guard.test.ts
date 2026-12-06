import { describe, expect, it } from "vitest";
import { JSON_GUARD_LIMITS, checkJsonShape, isJsonContainer } from "../src/lib/json-guard";

describe("garde des corps JSON", () => {
  it("laisse passer les envois normaux, y compris la plus grande liste légitime (2 000 cookies)", () => {
    expect(checkJsonShape({ title: "Veste", tags: ["a", "b"], photos: [{ url: "data:image/jpeg;base64,xx" }] })).toEqual({ ok: true });
    expect(checkJsonShape({ cookies: Array.from({ length: 2000 }, (_, i) => ({ name: `c${i}`, value: "v", domain: ".vinted.fr" })) })).toEqual({ ok: true });
    expect(checkJsonShape(null)).toEqual({ ok: true });
    // Une photo envoyée (Buffer de plusieurs centaines de Ko) n'est jamais parcourue octet par octet.
    expect(isJsonContainer(Buffer.alloc(800_000))).toBe(false);
    expect(checkJsonShape(Buffer.alloc(800_000))).toEqual({ ok: true });
    expect(checkJsonShape({ photo: new Uint8Array(800_000) })).toEqual({ ok: true });
    expect(isJsonContainer(Object.create(null))).toBe(true);
  });
  it("refuse une liste trop longue, trop de valeurs ou trop d'imbrication", () => {
    expect(checkJsonShape({ tags: Array(JSON_GUARD_LIMITS.maxArrayLength + 1).fill(0) })).toEqual({ ok: false, reason: "array_too_long" });
    expect(checkJsonShape({ rows: Array.from({ length: 20 }, () => Array(4000).fill(1)) })).toEqual({ ok: false, reason: "too_many_values" });
    expect(checkJsonShape({ wide: Object.fromEntries(Array.from({ length: 60_000 }, (_, i) => [`k${i}`, i])) })).toEqual({ ok: false, reason: "too_many_values" });
    let deep: unknown = 1;
    for (let i = 0; i < 100; i++) deep = [deep];
    expect(checkJsonShape(deep)).toEqual({ ok: false, reason: "too_deep" });
  });
});
