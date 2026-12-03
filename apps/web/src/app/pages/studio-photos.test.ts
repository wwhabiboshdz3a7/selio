import { describe, expect, it } from "vitest";
import { movePhoto } from "./studio/PhotoOrderer";

describe("Studio : ordre des photos", () => {
  it("avancer, reculer, mettre en couverture, glisser-déposer", () => {
    const l = ["a", "b", "c", "d"];
    expect(movePhoto(l, 1, 0)).toEqual(["b", "a", "c", "d"]);
    expect(movePhoto(l, 1, 2)).toEqual(["a", "c", "b", "d"]);
    expect(movePhoto(l, 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(movePhoto(l, 0, 3)).toEqual(["b", "c", "d", "a"]);
    expect(movePhoto(l, 2, 9)).toEqual(l);
  });
});
