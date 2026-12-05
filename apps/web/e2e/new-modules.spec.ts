import { expect, test } from "@playwright/test";
import { gotoApp, isMobile, openDemo } from "./helpers";

// PNG 1×1 valide : le navigateur doit pouvoir le décoder pour le compresser.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

test.describe("nouveaux modules", () => {
  test("générateur d'annonces : photos → préparation (tri, étiquette, mesures) → annonce → publication", async ({ page }) => {
    await openDemo(page);
    await gotoApp(page, "/app/studio");
    await expect(page.getByRole("heading", { name: "Générateur d'annonces" })).toBeVisible();
    await page.getByLabel("Importer des fichiers", { exact: true }).setInputFiles([{ name: "ralph-lauren-pull-bleu-marine-M.png", mimeType: "image/png", buffer: PNG }]);
    await expect(page.getByText("Couverture", { exact: true })).toBeVisible();
    // La marque vient du vendeur : rien n'est lu sur une vraie photo par le simulateur, rien n'est déduit du nom du fichier.
    await page.getByLabel("Marque (facultatif)").fill("Ralph Lauren");
    await page.getByRole("button", { name: "Préparer l'annonce" }).click();
    await expect(page.getByRole("heading", { name: "Tri des photos" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/1 photo rangée en 1 article/)).toBeVisible();
    await page.getByRole("button", { name: "Continuer vers l'étiquette" }).click();
    await expect(page.getByRole("heading", { name: "Étiquette" })).toBeVisible();
    await expect(page.getByLabel("Marque", { exact: true })).toHaveValue("Ralph Lauren");
    await expect(page.getByText("Indiquée par le vendeur").first()).toBeVisible();
    // Taille et matière : illisibles → champs vides avec leur question, jamais « M » deviné d'après le nom du fichier.
    await expect(page.getByLabel("Taille", { exact: true })).toHaveValue("");
    await expect(page.getByText("À renseigner").first()).toBeVisible();
    await expect(page.getByText(/Quelle taille est indiquée sur l'étiquette/)).toBeVisible();
    await page.getByRole("button", { name: "Continuer vers les mesures" }).click();
    await expect(page.getByText("Jamais de mesure inventée")).toBeVisible();
    await expect(page.getByText(/Aucune photo avec un mètre ruban pour cet article/)).toBeVisible();
    await page.getByRole("button", { name: "Générer l'annonce" }).click();
    await expect(page.getByText("Annonce proposée")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByLabel(/Titre/).first()).toHaveValue(/Ralph Lauren/);
    await expect(page.getByRole("region", { name: "Provenance des champs" })).toContainText("Indiquée par le vendeur");
    await page.getByRole("button", { name: /^Publier( quand même)?$/ }).click();
    await expect(page.getByRole("heading", { name: "Annonce mise en vente" })).toBeVisible();
  });

  test("dressing intelligent : à republier selon la gestion de stock, variantes prêtes, republication enregistrée, 8 republications préfaites", async ({ page }) => {
    await openDemo(page);
    await gotoApp(page, "/app/dressing");
    await expect(page.getByRole("heading", { name: "Dressing intelligent" })).toBeVisible();
    // Le compteur « À republier » (délais de la gestion de stock intelligente) filtre la liste.
    await page.getByRole("button", { name: /^Afficher les \d+ annonce\(s\) à republier$/ }).click();
    await expect(page.getByRole("radio", { name: /À republier/ })).toHaveAttribute("aria-checked", "true");
    const card = page.getByRole("article").filter({ has: page.getByRole("button", { name: "Republier", exact: true }) }).first();
    const title = (await card.getByRole("link").first().textContent())?.trim() ?? "";
    expect(title).not.toBe("");
    await card.getByRole("button", { name: "Republier", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: `Republier « ${title} »` });
    await expect(dialog.getByText(/^Conseillée : variante \d+ « .+ »$/)).toBeVisible();
    // Dix variantes déjà prêtes (titre, description, prix, couverture, créneau).
    await expect(dialog.getByRole("button", { name: "J'ai republié avec cette variante" })).toHaveCount(10);
    // La variante choisie s'applique à l'annonce (nouveau titre) et la republication est enregistrée.
    const first = dialog.getByRole("listitem").first();
    const variantTitle = (await first.getByText(/^« .+ »$/).textContent())?.trim() ?? "";
    expect(variantTitle).toMatch(/^« .+ »$/);
    await first.getByRole("button", { name: "J'ai republié avec cette variante" }).click();
    await expect(page.getByText(`Republication enregistrée : ${variantTitle}`)).toBeVisible();
    await expect(dialog).toBeHidden();
    // Délais par catégorie et moments de la journée se règlent dans la gestion de stock intelligente.
    await page.getByRole("link", { name: "Configurer", exact: true }).first().click();
    await expect(page).toHaveURL(/\/app\/gestion-stock$/);
    await expect(page.getByRole("heading", { name: "Gestion de stock intelligente" })).toBeVisible();
    // Plus de calendrier manuel ni de recette à choisir : les 4 meilleurs moments de la journée, tous les jours.
    await expect(page.getByText("Calendrier manuel")).toHaveCount(0);
    await expect(page.getByText("Relance avec petit prix")).toHaveCount(0);
    await expect(page.getByTestId("day-moments")).toContainText("Tous les jours : 7 h – 9 h, 12 h – 14 h, 18 h – 20 h, 20 h – 22 h");
    // « Nouvelle règle » marche toujours : catégorie au choix, nombre de jours libre.
    await page.getByTestId("stock-rule-add").click();
    const rule = page.getByRole("dialog");
    await rule.getByTestId("stock-rule-days").fill("11");
    await rule.getByRole("button", { name: "Enregistrer la règle" }).click();
    await expect(page.getByText("Réglages enregistrés", { exact: true })).toBeVisible();
    await expect(page.getByTestId("stock-rule").filter({ hasText: "11 jours" })).toHaveCount(1);
  });

  test("Selio Track, achat auto et galerie de graphiques", async ({ page }) => {
    await openDemo(page);
    await gotoApp(page, "/track");
    // Statistiques seulement : filtres suivis, quotas du mois et source des données (simulateur en démonstration).
    await expect(page.getByRole("heading", { name: "Filtres suivis" })).toBeVisible();
    await expect(page.getByText("Source des données")).toBeVisible();
    await expect(page.getByText("Simulateur", { exact: true })).toBeVisible();
    await gotoApp(page, "/app/auto-buy");
    await expect(page.getByText("Garde-fous")).toBeVisible();
    await page.getByRole("button", { name: "Annuler l'achat" }).first().click();
    // Le toast (exact) ; la ligne de l'achat affiche aussi sa note « Achat automatique annulé dans le délai… ».
    await expect(page.getByText("Achat automatique annulé", { exact: true })).toBeVisible();
    await gotoApp(page, "/app");
    await page.getByRole("radio", { name: "Ce mois-ci" }).click();
    await page.getByRole("button", { name: "Personnaliser" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /Heures des ventes/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Terminé" }).click();
    await expect(page.getByRole("heading", { name: "Heures des ventes" })).toBeVisible();
  });

  test("menu latéral : suit le défilement, bloc compte toujours visible", async ({ page }) => {
    await openDemo(page);
    test.skip(isMobile(page), "Menu en tiroir sur mobile");
    // Page longue de Selio Manager (les bonnes affaires appartiennent désormais à Selio Bot, sans bouton « Générer »).
    await gotoApp(page, "/app/automatisation");
    const account = page.getByRole("button", { name: /Marie Lefèvre/ });
    await expect(account).toBeInViewport();
    await page.mouse.wheel(0, 4000);
    await page.waitForTimeout(300);
    await expect(account).toBeInViewport();
    await expect(page.getByRole("link", { name: "Générer une annonce" }).first()).toBeInViewport();
  });
});
