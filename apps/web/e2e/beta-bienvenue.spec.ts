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
  // Visite guidée : l'étoile montre les menus, pastilles de progression, retour en arrière possible.
  const tour = page.getByTestId("star-tour");
  await expect(tour).toBeVisible();
  const dots = tour.getByRole("img", { name: /^Étape 1 sur \d$/ });
  await expect(dots).toBeVisible();
  await tour.getByTestId("star-tour-next").click();
  await expect(tour.getByRole("img", { name: /^Étape 2 sur/ })).toBeVisible();
  await tour.getByTestId("star-tour-prev").click();
  await expect(tour.getByRole("img", { name: /^Étape 1 sur/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tour).toHaveCount(0);
});

test.describe("réduire les animations", () => {
  test.use({ reducedMotion: "reduce" });
  test("tout est affiché d'emblée, immobile, sans particules", async ({ page }) => {
    await openDemo(page);
    await page.goto("/app/bienvenue");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const word = page.locator("h1 .bw-word").first();
    expect(await word.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
    await expect(page.getByTestId("beta-welcome")).toHaveAttribute("data-motion", "reduced");
    // Particules (éclats et étincelles) masquées.
    for (const el of await page.locator(".bw-flare, .bw-spark").all()) expect(await el.evaluate((e) => getComputedStyle(e).display)).toBe("none");
  });
});
