import { expect, test } from "@playwright/test";
import { gotoApp, openDemo } from "./helpers";

test("connecteur IA (MCP) : ce que l'IA peut faire expliqué, la clé se crée dans Sécurité (une seule fois affichée)", async ({ page }) => {
  await openDemo(page);
  await gotoApp(page, "/app/settings/connecteur");
  await expect(page.getByRole("heading", { name: "Connecteur IA (MCP)" })).toBeVisible();
  await expect(page.getByTestId("mcp-capabilities")).toContainText("Combien j'ai vendu cette semaine ?");
  await expect(page.getByTestId("mcp-token-create")).toHaveCount(0);
  await page.getByRole("link", { name: "Créer une clé" }).click();
  await expect(page).toHaveURL(/\/app\/settings\/security/);
  await page.getByTestId("mcp-token-create").click();
  const secret = (await page.getByTestId("mcp-token-secret").textContent())?.trim() ?? "";
  expect(secret).toMatch(/^slx_/);
  await expect(page.getByText("Jamais utilisée")).toBeVisible();
});
