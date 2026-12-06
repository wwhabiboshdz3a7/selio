import { expect, test } from "@playwright/test";
import { openDemo } from "./helpers";

test("accueil de la bêta : animation complète, puis « Commencer » mène au démarrage", async ({ page }) => {
  await openDemo(page);
  await page.goto("/app/bienvenue");
  await expect(page.getByRole("heading", { level: 1, name: "Bienvenue dans la bêta Selio" })).toBeVisible();
  const start = page.getByTestId("beta-welcome-start");
  await expect(start).toBeVisible();
  // À la fin de la chorégraphie (~2,6 s), le titre est net et entièrement opaque.
  await page.waitForTimeout(3000);
  const word = page.locator("h1 .bw-word").first();
  expect(await word.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
  await start.click();
  await expect(page).toHaveURL(/\/app\/onboarding$/);
});

test.describe("réduire les animations", () => {
  test.use({ reducedMotion: "reduce" });
  test("tout est affiché d'emblée, immobile, sans particules", async ({ page }) => {
    await openDemo(page);
    await page.goto("/app/bienvenue");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const word = page.locator("h1 .bw-word").first();
    expect(await word.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
    expect(await page.locator(".bw-p").first().evaluate((el) => getComputedStyle(el).display)).toBe("none");
  });
});
