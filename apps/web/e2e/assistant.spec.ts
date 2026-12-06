import { expect, test } from "@playwright/test";
import { gotoApp, isMobile, openDemo } from "./helpers";

test("assistant : suggestion liée à la page, réponse animée, copier, discussion gardée au rechargement, Échap, nouvelle discussion", async ({ page }) => {
  await openDemo(page);
  await gotoApp(page, "/app/comptabilite");
  const launcher = page.getByTestId(isMobile(page) ? "assistant-launcher-mobile" : "assistant-launcher");
  await launcher.click();
  const panel = page.getByTestId("assistant-panel");
  // Première suggestion : la question de l'aide liée à la page affichée.
  const chips = panel.getByRole("group", { name: "Exemples de demandes" }).getByRole("button");
  await expect(chips.first()).toHaveText(/livre des recettes/);
  await expect(panel.getByText(/baisser le prix/)).toHaveCount(0);
  await chips.first().click();
  await expect(panel.getByTestId("assistant-message").last()).toContainText("Comptabilité");
  await expect(panel.getByTestId("assistant-copy").last()).toBeVisible();
  // La discussion reste après un rechargement de la page.
  await page.reload();
  await page.getByTestId(isMobile(page) ? "assistant-launcher-mobile" : "assistant-launcher").click();
  await expect(page.getByTestId("assistant-panel").getByTestId("assistant-message").last()).toContainText("Comptabilité");
  // Échap ferme l'assistant.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("assistant-panel")).toHaveCount(0);
  // Nouvelle discussion : retour au message d'accueil.
  await page.getByTestId(isMobile(page) ? "assistant-launcher-mobile" : "assistant-launcher").click();
  await page.getByTestId("assistant-reset").click();
  await expect(page.getByTestId("assistant-panel").getByTestId("assistant-message")).toHaveCount(1);
});
