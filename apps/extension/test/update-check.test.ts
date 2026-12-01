import { describe, expect, it } from "vitest";
import { checkForUpdate, isNewer } from "../src/background/update-check";

const site = "https://seliovprod.netlify.app";
const json = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("nouvelle version de l'extension publiée sur le site", () => {
  it("compare les versions", () => {
    expect(isNewer("0.3.4", "0.3.3")).toBe(true);
    expect(isNewer("0.10.0", "0.9.9")).toBe(true);
    expect(isNewer("0.3.3", "0.3.3")).toBe(false);
    expect(isNewer("0.3.2", "0.3.3")).toBe(false);
  });

  it("signale une version plus récente avec le lien du zip ; rien sinon, ni si le site est injoignable", async () => {
    expect(await checkForUpdate(site, "0.3.3", json({ version: "0.3.4" }))).toMatchObject({ latest: "0.3.4", downloadUrl: `${site}/extension/selio-extension.zip` });
    expect(await checkForUpdate(site, "0.3.3", json({ version: "0.3.3" }))).toBeNull();
    expect(await checkForUpdate(site, "0.3.3", json({}, 404))).toBeNull();
    expect(await checkForUpdate(site, "0.3.3", (async () => { throw new Error("réseau"); }) as unknown as typeof fetch)).toBeNull();
    expect(await checkForUpdate(null, "0.3.3", json({ version: "9.0.0" }))).toBeNull();
    expect(await checkForUpdate("http://localhost:5173", "0.3.3", json({ version: "9.0.0" }))).toBeNull();
  });
});
