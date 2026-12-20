import { expect, test } from "@playwright/test";
import { gotoApp, openDemo } from "./helpers";

/**
 * Site public (cible « public ») : Selio Admin n'y existe pas (site séparé), l'extension s'installe depuis
 * l'application, pas à pas.
 */
test.describe("site public sans Selio Admin", () => {
  test("/admin et ses pages : la page 404 de la vitrine", async ({ page }) => {
    for (const path of ["/admin", "/admin/comptes", "/admin/supervision"]) {
      await page.goto(path);
      await expect(page.getByTestId("page-404")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Page introuvable" })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Sections de l'administration" })).toHaveCount(0);
    }
  });

  test("une opératrice (Marie, démo) n'a aucun lien « Administration » dans l'application", async ({ page }) => {
    await openDemo(page, "/app/espaces");
    await expect(page.getByRole("link", { name: /Administration/ })).toHaveCount(0);
    await expect(page.locator('a[href^="/admin"]')).toHaveCount(0);
  });
});

test.describe("installation guidée de l'extension", () => {
  test("Démarrage : ajouter l'extension depuis le Chrome Web Store, puis ajouter ses comptes Vinted (sans jeton)", async ({ page }) => {
    await openDemo(page, "/app/onboarding");
    await page.getByRole("button", { name: /Extension et comptes Vinted/ }).click();
    const guide = page.getByTestId("extension-guide");
    await expect(guide).toBeVisible();
    for (const step of ["Ajouter l'extension à Chrome", "Ajouter vos comptes Vinted"]) {
      await expect(guide.getByRole("heading", { name: step })).toBeVisible();
    }
    await expect(guide.getByRole("heading", { name: "Relier l'extension à votre compte Selio" })).toHaveCount(0);
    await expect(page.getByTestId("extension-store")).toHaveAttribute("href", "https://chromewebstore.google.com/detail/mindocnojjokpbiakankkjmmnnbhnfmk");
    await expect(page.getByTestId("schema-epingler")).toBeVisible();
    await expect(guide).not.toContainText("Mode développeur");
    // Le jeton reste un secours replié (« La liaison ne se fait pas ? ») : aucun bouton visible d'emblée.
    await expect(guide.getByRole("button", { name: "Créer un jeton" })).toHaveCount(0);
    await expect(page.getByTestId("extension-status")).toBeVisible();
    // Jamais de mot de passe Vinted demandé.
    await expect(guide).toContainText("ne vous demande jamais votre mot de passe Vinted");
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await guide.getByRole("link", { name: "Ajouter un compte à la main" }).click();
    await expect(page.getByRole("dialog", { name: "Ajouter un compte Vinted" })).toBeVisible();
  });

  test("Comptes Vinted : le même parcours, avec la configuration de départ", async ({ page }) => {
    await openDemo(page);
    await gotoApp(page, "/app/accounts");
    const section = page.getByTestId("extension-install-section");
    await expect(section).toBeVisible();
    if (!(await section.getAttribute("open"))) await section.getByText("Installer l'extension Selio, pas à pas").click();
    await expect(section.getByRole("heading", { name: "Configuration de départ" })).toBeVisible();
    await expect(section.getByRole("link", { name: "Marges et négociation" })).toHaveAttribute("href", "/app/automatisation/negociation");
  });
});
