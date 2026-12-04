import { expect, test } from "@playwright/test";
import { gotoApp, openDemo } from "./helpers";

test("messages aux favoris par type d'article : règle ajoutée, coupée pour un type, enregistrée", async ({ page }) => {
  await openDemo(page);
  await gotoApp(page, "/app/automatisation/favoris");
  const rules = page.getByTestId("favorite-type-rules");
  await expect(rules).toContainText("Aucune règle");
  await rules.getByTestId("favorite-type-add").click();
  const rule = rules.getByTestId("favorite-type-rule").first();
  await expect(rule).toBeVisible();
  const write = rule.getByRole("switch");
  await expect(write).toHaveAttribute("aria-checked", "true");
  await write.click();
  await expect(rule).toContainText("Aucun message aux favoris pour ce type");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await page.reload();
  await expect(page.getByTestId("favorite-type-rule").first().getByRole("switch")).toHaveAttribute("aria-checked", "false");
});
