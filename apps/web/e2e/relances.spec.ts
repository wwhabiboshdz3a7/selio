import { expect, test } from "@playwright/test";
import { gotoApp, openDemo } from "./helpers";

test("relances : le réglage (interrupteur et message) est en tête de la page, avec les comptes concernés", async ({ page }) => {
  await openDemo(page);
  await gotoApp(page, "/app/automatisation/relances");
  const settings = page.getByTestId("follow-up-settings");
  await expect(settings.getByRole("switch", { name: /Relancer après 24 h sans réponse/ })).toBeVisible();
  await expect(settings.getByRole("textbox", { name: "Message de relance" })).toBeVisible();
  await expect(page.getByTestId("account-scope-followUps")).toBeVisible();
});
