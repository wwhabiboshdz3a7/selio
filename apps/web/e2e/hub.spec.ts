import { expect, test, type Page } from "@playwright/test";
import { isMobile, openDemo } from "./helpers";

/** Offre de la démonstration changée dans son état local (comme un changement d'offre), puis page rechargée. */
async function setDemoPlan(page: Page, plan: "starter" | "pro"): Promise<void> {
  await page.evaluate((p) => {
    const raw = JSON.parse(localStorage.getItem("selio.demo.v1") ?? "{}");
    const starter = p === "starter";
    raw.subscription = { ...raw.subscription, plan: p, status: "active", quotas: { ...raw.subscription.quotas, studioListingsPerMonth: starter ? 0 : 20, trackFiltersFollowed: starter ? 0 : 5 } };
    localStorage.setItem("selio.demo.v1", JSON.stringify(raw));
  }, plan);
  await page.reload();
}

async function noHorizontalOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
}

test.describe("Selio Hub", () => {
  test("accueil, accès, recherche au clavier", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openDemo(page, null);
    await expect(page.getByRole("heading", { level: 1, name: "Bonjour Marie, bienvenue dans Selio" })).toBeVisible();
    await expect(page.getByTestId("hub-access-summary")).toHaveText("Vous avez accès à 5 filiales sur 5");
    await expect(page).toHaveTitle("Selio Hub");
    await noHorizontalOverflow(page);

    const box = page.getByRole("combobox", { name: "Rechercher une filiale ou une page" }).first();
    await box.fill("Selio Track");
    const options = page.getByRole("listbox", { name: "Résultats de la recherche" }).getByRole("option");
    await expect(options.first()).toContainText("Selio Track");
    await expect(options.nth(1)).toContainText("Selio Manager");
    await box.press("Escape");
    await expect(box).toHaveValue("");
    // « tendances » → Selio Track ; Entrée l'ouvre.
    await box.fill("tendances");
    await expect(options.first()).toContainText("Selio Track");
    await box.press("ArrowDown");
    await box.press("ArrowUp");
    await box.press("Enter");
    await expect(page).toHaveURL(/\/track$/);
    await expect(page).toHaveTitle("Selio Track");
    // Depuis une filiale, le sélecteur « Vous êtes dans » cherche aussi.
    if (isMobile(page)) await page.getByRole("button", { name: "Ouvrir le menu" }).click();
    await page.getByRole("button", { name: /Changer d'espace/ }).last().click();
    const inner = page.getByRole("navigation", { name: "Changer d'espace" }).getByRole("combobox");
    await inner.fill("messagerie");
    await inner.press("Enter");
    await expect(page).toHaveURL(/\/app\/messages$/);
    expect(errors).toEqual([]);
  });

  test("« − » retire une filiale du hub, gardé au rechargement ; « + » la remet", async ({ page }) => {
    await openDemo(page, null);
    await page.getByRole("button", { name: "Retirer Selio Bot de votre hub" }).click();
    await expect(page.getByRole("article", { name: "Selio Bot", exact: true })).toHaveCount(0);
    const removed = page.getByRole("region", { name: "Retirées de votre hub" });
    await expect(removed.getByText("Selio Bot", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("region", { name: "Retirées de votre hub" }).getByText("Selio Bot", { exact: true })).toBeVisible();
    await expect(page.getByTestId("hub-access-summary")).toHaveText("Vous avez accès à 5 filiales sur 5");
    await noHorizontalOverflow(page);
    await page.getByRole("button", { name: "Ajouter Selio Bot à votre hub" }).click();
    await expect(page.getByRole("article", { name: "Selio Bot", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Retirées de votre hub" })).toHaveCount(0);
  });

  test("Starter : 3 filiales sur 5, cadenas sur Studio et Track", async ({ page }) => {
    await openDemo(page, null);
    await setDemoPlan(page, "starter");
    await expect(page.getByTestId("hub-access-summary")).toHaveText("Vous avez accès à 3 filiales sur 5");
    const locked = page.getByRole("region", { name: "Avec une offre supérieure" });
    for (const name of ["Selio Studio", "Selio Track"]) {
      const card = locked.getByRole("article", { name: new RegExp(`^${name}`) });
      await expect(card).toBeVisible();
      await expect(card.getByText("Disponible avec une offre supérieure — bientôt")).toBeVisible();
      await expect(card.getByRole("link")).toHaveCount(0);
    }
    await expect(page.getByRole("link", { name: "Ouvrir Selio Bot", exact: true })).toBeVisible();
    await noHorizontalOverflow(page);
  });

  test("filiale seule : nouvel onglet depuis le hub, écran propre, retour au hub", async ({ page, context }) => {
    await openDemo(page, null);
    const link = page.getByRole("link", { name: "Ouvrir Selio Track dans un nouvel onglet" });
    await expect(link).toHaveAttribute("href", "/filiale/track");
    const [tab] = await Promise.all([context.waitForEvent("page"), link.click()]);
    await tab.waitForURL((url) => url.pathname === "/track");
    await expect(tab).toHaveTitle("Selio Track");
    await expect(tab.locator(".app-shell")).toHaveAttribute("data-standalone", "track");
    await expect(tab.getByRole("heading", { level: 1, name: "Tableau de bord" })).toBeVisible();
    await expect(tab.getByRole("button", { name: /Changer d'espace/ })).toHaveCount(0);
    // Lien profond et rechargement : toujours l'écran de la filiale seule.
    await tab.goto("/filiale/track/filtres");
    await tab.waitForURL((url) => url.pathname === "/track/filtres");
    await tab.reload();
    await expect(tab.locator(".app-shell")).toHaveAttribute("data-standalone", "track");
    if (isMobile(tab)) await tab.getByRole("button", { name: "Ouvrir le menu" }).click();
    await tab.getByRole("link", { name: "Retour au hub" }).last().click();
    await tab.waitForURL((url) => url.pathname === "/app/espaces");
    await expect(tab.locator(".app-shell")).not.toHaveAttribute("data-standalone", /.*/);
    // L'onglet du hub n'a pas changé d'écran.
    await expect(page.getByRole("heading", { level: 1, name: "Bonjour Marie, bienvenue dans Selio" })).toBeVisible();
    await noHorizontalOverflow(tab);
  });
});
