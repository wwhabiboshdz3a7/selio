import { expect, test } from "@playwright/test";
import { gotoApp, openDemo } from "./helpers";

test("connecteur IA (MCP) : jeton créé et affiché une fois, instructions prêtes à copier avec le jeton", async ({ page }) => {
  await openDemo(page);
  await gotoApp(page, "/app/settings/connecteur");
  await expect(page.getByRole("heading", { name: "Connecteur IA (MCP)" })).toBeVisible();
  await page.getByTestId("mcp-token-create").click();
  const secret = (await page.getByTestId("mcp-token-secret").textContent())?.trim() ?? "";
  expect(secret).toMatch(/^slx_/);
  await expect(page.getByText(`Authorization: Bearer ${secret}`).first()).toBeVisible();
  await expect(page.getByText("Jamais utilisé")).toBeVisible();
});
