import { expect, test } from "@playwright/test";
import { gotoApp, openDemo } from "./helpers";

test("Studio › Règles de classement : une règle par type d'article (couverture, style), enregistrée", async ({ page }) => {
  await openDemo(page);
  await gotoApp(page, "/studio/regles");
  await expect(page.getByRole("heading", { name: "Règles de classement" })).toBeVisible();
  await expect(page.getByTestId("studio-rules-explain")).toContainText("photo de couverture");
  await page.getByRole("button", { name: "Jean : pliée" }).click();
  await expect(page.getByTestId("studio-rule")).toHaveCount(1);
  await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(page.getByText("Règles de classement enregistrées")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("studio-rule")).toHaveCount(1);
});
