import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MIGRATIONS_DIR } from "./migrate";
import { LATEST_MIGRATION } from "./migrations-list";

describe("dernière migration connue du code", () => {
  it("LATEST_MIGRATION est le dernier fichier de packages/db/migrations (à changer avec chaque migration)", () => {
    const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
    expect(LATEST_MIGRATION).toBe(files[files.length - 1]);
  });
});
