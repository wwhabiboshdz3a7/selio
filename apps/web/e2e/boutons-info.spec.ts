import { expect, test } from "@playwright/test";
import { gotoApp, openDemo } from "./helpers";

test("bouton « info » du titre : explique la fonction en deux phrases et ouvre la bonne réponse de l'aide", async ({ page }) => {
  await openDemo(page);
  await gotoApp(page, "/app/automatisation/negociation");
  const button = page.getByRole("button", { name: "À quoi sert cette page ?" });
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await button.click();
  const panel = page.getByTestId("page-info-panel");
  await expect(panel).toContainText("l'IA décide la remise de chaque article");
  await panel.getByRole("link", { name: "En savoir plus dans l'aide" }).click();
  await expect(page).toHaveURL(/\/app\/help#tuto-negociation-ia$/);
  // Une page sans explication n'a pas de bouton (jamais de bulle vide).
  await gotoApp(page, "/app/settings/apparence");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.getByTestId("page-info-button")).toHaveCount(0);
});
