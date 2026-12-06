import { expect, test } from "@playwright/test";
import { gotoApp, openDemo } from "./helpers";

test("comptabilité : livre des recettes, registre des achats, chiffre d'affaires à déclarer, export CSV", async ({ page }) => {
  await openDemo(page);
  await gotoApp(page, "/app/comptabilite");
  await expect(page.getByRole("heading", { name: "Comptabilité", level: 1 })).toBeVisible();
  const receipts = page.getByTestId("accounting-receipts");
  await expect(receipts.getByRole("heading", { name: /Livre des recettes/ })).toBeVisible();
  await expect(receipts.locator("tbody tr").first()).toContainText(/Vente : /);
  // Export CSV du livre des recettes.
  const [download] = await Promise.all([page.waitForEvent("download"), receipts.getByRole("button", { name: "Télécharger (CSV)" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^selio-livre-des-recettes-\d{4}\.csv$/);
  // Registre des achats.
  await page.getByRole("tab", { name: "Registre des achats" }).click();
  await expect(page.getByTestId("accounting-purchases").locator("tbody tr").first()).toBeVisible();
  // À déclarer : 4 trimestres et 12 mois.
  await page.getByRole("tab", { name: "À déclarer" }).click();
  const declare = page.getByTestId("accounting-declare");
  await expect(declare.getByText(/^[1-4](er|e) trimestre$/)).toHaveCount(4);
  await expect(declare.getByRole("row")).toHaveCount(13);
});
