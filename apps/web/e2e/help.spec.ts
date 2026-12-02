import { expect, test } from "@playwright/test";
import { gotoApp, isMobile, openDemo } from "./helpers";

test.describe("aide de l'application", () => {
  test("menu « Aide », question à l'assistant (démonstration signalée) et sources cliquables", async ({ page }) => {
    await openDemo(page);
    if (isMobile(page)) await page.getByRole("button", { name: "Ouvrir le menu" }).click();
    const nav = isMobile(page) ? page.getByRole("dialog", { name: "Menu" }) : page.getByRole("navigation", { name: "Navigation de l'application" });
    await nav.locator('a[href="/app/help"]').click();
    await expect(page).toHaveURL(/\/app\/help$/);
    await expect(page.getByRole("heading", { name: "Aide", exact: true })).toBeVisible();
    await expect(page.getByText("Démonstration : réponses tirées de la FAQ")).toBeVisible();

    await page.getByLabel("Votre question").fill("Puis-je connecter plusieurs comptes Vinted ?");
    await page.getByRole("button", { name: "Demander" }).click();
    await expect(page.getByTestId("help-origin")).toHaveText("Réponse tirée de la FAQ");
    // Offres 1 / 3 / 10 (D18) : la réponse reprend le nombre de comptes de chaque offre.
    await expect(page.getByText(/1\scompte avec Starter, jusqu'à\s3\savec Pro .*jusqu'à\s10\savec Agence/).first()).toBeVisible();
    await page.getByRole("link", { name: /Puis-je connecter plusieurs comptes Vinted\s\?\s·\sComptes Vinted et extension/ }).click();
    await expect(page).toHaveURL(/\/app\/help#plusieurs-comptes$/);
    const entry = page.locator("details#plusieurs-comptes");
    await expect(entry).toHaveAttribute("open", "");
    // Dans l'application, la réponse mène à la page où agir.
    await expect(entry.getByRole("link", { name: "Comptes Vinted" })).toHaveAttribute("href", "/app/accounts");

    // Hors du champ de l'aide : aucune invention.
    await page.getByLabel("Votre question").fill("Quel temps fera-t-il demain à Lyon ?");
    await page.getByRole("button", { name: "Demander" }).click();
    await expect(page.getByTestId("help-origin")).toHaveText("Aucune réponse dans la FAQ");
  });

  test("abonnement : essai de 14 jours, trois offres, et « Mon utilisation » avec une jauge par compteur", async ({ page }) => {
    await openDemo(page);
    await gotoApp(page, "/app/settings/billing");
    await expect(page.getByText("Essai 14 jours")).toBeVisible();
    await expect(page.getByText(/jours? d'essai restants?/)).toBeVisible();
    // Ce que l'offre donne : comptes, équipe, stock ; puis les trois offres et le « sur devis ».
    await expect(page.getByRole("progressbar")).toHaveCount(3);
    await expect(page.getByRole("progressbar", { name: "Comptes Vinted" })).toBeVisible();
    for (const name of ["Starter", "Pro", "Agence"]) await expect(page.getByText(new RegExp(`^${name}`)).first()).toBeVisible();
    // Démo : carte déjà enregistrée pendant l'essai, chaque offre peut être retenue pour la fin de l'essai.
    await expect(page.getByRole("button", { name: "Choisir cette offre" })).toHaveCount(3);
    // La périodicité a été fixée avec la carte : pas de sélecteur, un rappel en toutes lettres.
    await expect(page.getByText(/Périodicité : mensuelle/)).toBeVisible();
    // L'état de la carte (la phrase de périodicité mentionne aussi « la carte enregistrée »).
    const card = page.getByRole("definition").filter({ has: page.getByRole("button", { name: "Changer de carte" }) });
    await expect(card.getByText("Carte enregistrée", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Résilier" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Voir mes factures/ })).toHaveAttribute("href", "/app/settings/invoices");
    await expect(page.getByText("Plus de 10 comptes Vinted")).toBeVisible();
    // Mon utilisation : une jauge par compteur limité, « utilisé / quota », date de remise à zéro, alerte à 80 %.
    await page.getByRole("link", { name: "Mon utilisation du mois" }).click();
    await expect(page).toHaveURL(/\/app\/settings\/usage$/);
    await expect(page.getByRole("heading", { name: "Mon utilisation" })).toBeVisible();
    await expect(page.getByText(/remise à zéro le/)).toBeVisible();
    for (const name of ["Annonces Studio", "Photos portées", "Scans de niche", "Recherches par photo", "Filtres suivis"]) {
      await expect(page.getByRole("progressbar", { name })).toBeVisible();
    }
    // Bêta : aucune limite visible pour mon IA perso ni les automatisations ; leur activité reste affichée, sans quota.
    for (const name of [/IA perso/, /Actions automatiques/, /Actions Cloud/]) await expect(page.getByRole("progressbar", { name })).toHaveCount(0);
    await expect(page.getByText("Sans quota : pour information.")).toBeVisible();
    await expect(page.getByText("Réponses de mon IA perso", { exact: true })).toBeVisible();
    await expect(page.getByRole("progressbar", { name: "Annonces Studio" })).toHaveAttribute("aria-valuetext", /sur 20\)$/);
  });

  test("assistant : « Parler à un conseiller » envoie le message à l'équipe (démonstration, sur les trois tailles d'écran)", async ({ page }) => {
    await openDemo(page);
    await page.getByTestId(isMobile(page) ? "assistant-launcher-mobile" : "assistant-launcher").click();
    const panel = page.getByTestId("assistant-panel");
    await panel.getByRole("textbox", { name: "Votre demande" }).fill("je veux parler à un conseiller");
    await panel.getByRole("button", { name: "Envoyer", exact: true }).click();
    await expect(panel.getByText("Message pour un conseiller")).toBeVisible();
    await panel.getByRole("textbox", { name: "Votre demande" }).fill("Mon extension ne publie pas mes annonces");
    await panel.getByRole("button", { name: "Envoyer au conseiller" }).click();
    await expect(panel.getByText(/Démonstration : rien n'est envoyé/)).toBeVisible();
    await expect(panel.getByTestId("assistant-advisor")).toBeVisible();
  });

  test("assistant : recherche sur internet, compteur du jour (démonstration)", async ({ page }) => {
    await openDemo(page);
    await page.getByTestId(isMobile(page) ? "assistant-launcher-mobile" : "assistant-launcher").click();
    const panel = page.getByTestId("assistant-panel");
    await expect(panel.getByTestId("assistant-web")).toHaveText(/3\/3/);
    await panel.getByTestId("assistant-web").click();
    await panel.getByRole("textbox", { name: "Votre demande" }).fill("Quelles marques se vendent en décembre ?");
    await panel.getByRole("button", { name: "Rechercher sur internet" }).click();
    await expect(panel.getByText(/Rien n'a été recherché/)).toBeVisible();
    await expect(panel.getByText("2 recherches sur internet restantes aujourd'hui.")).toBeVisible();
    await expect(panel.getByTestId("assistant-web")).toHaveText(/2\/3/);
  });
});
