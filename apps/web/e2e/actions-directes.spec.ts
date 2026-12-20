import { expect, test } from "@playwright/test";
import { gotoApp, isMobile, openDemo } from "./helpers";

test.describe("assistant qui agit et ergonomie ordinateur", () => {
  test("assistant : « je veux vendre… » ouvre Studio déjà rempli ; « trouve-moi… » ouvre une recherche pré-remplie", async ({ page }) => {
    await openDemo(page);
    const launcher = () => page.getByTestId(isMobile(page) ? "assistant-launcher-mobile" : "assistant-launcher");
    await launcher().click();
    let panel = page.getByTestId("assistant-panel");
    await panel.getByRole("textbox").fill("Je veux vendre ma veste Levi's taille M, achetée 12 €");
    await panel.getByRole("textbox").press("Enter");
    await page.waitForURL((u) => u.pathname === "/studio");
    const pre = page.getByTestId("studio-prefilled");
    await expect(pre).toContainText("Veste ou manteau");
    await expect(pre).toContainText("Marque Levi's");
    await expect(pre).toContainText("Taille M");
    await expect(pre).toContainText("Achat 12,00 €");
    await expect(page.getByLabel("Marque (facultatif)")).toHaveValue("Levi's");
    // L'adresse est nettoyée : un rechargement ne re-remplit rien.
    expect(new URL(page.url()).search).toBe("");

    // Sur téléphone, l'assistant s'est replié pour montrer la page : on le rouvre.
    // (s'il n'est pas déjà rouvert : un clic de trop le refermerait).
    panel = page.getByTestId("assistant-panel");
    if (isMobile(page) && !(await panel.getByRole("textbox").isVisible())) await launcher().click();
    await expect(panel.getByRole("textbox")).toBeVisible();
    await expect(panel.getByTestId("assistant-filled").last()).toContainText("Marque : Levi's");
    await panel.getByRole("textbox").fill("Trouve-moi des Levi's 501 W30 à moins de 25 €");
    await panel.getByRole("textbox").press("Enter");
    await page.waitForURL((u) => u.pathname === "/app/radar");
    const dialog = page.getByRole("dialog", { name: "Nouvelle recherche" });
    await expect(dialog.getByTestId("search-keywords")).toHaveValue("501");
    await expect(dialog.getByLabel("Marques")).toHaveValue("Levi's");
    await expect(dialog.getByLabel("Tailles")).toHaveValue("W30");
  });

  test("assistant : chiffres sur place ; pause seulement après un clic", async ({ page }) => {
    await openDemo(page);
    await page.getByTestId(isMobile(page) ? "assistant-launcher-mobile" : "assistant-launcher").click();
    const panel = page.getByTestId("assistant-panel");
    await panel.getByRole("textbox").fill("Combien j'ai vendu ce mois-ci ?");
    await panel.getByRole("textbox").press("Enter");
    await expect(panel.getByTestId("assistant-message").last()).toContainText(/2026 : (aucune vente|\d+ ventes?)/);
    await panel.getByRole("textbox").fill("mets tout en pause");
    await panel.getByRole("textbox").press("Enter");
    await expect(panel.getByTestId("assistant-message").last()).toContainText("Confirmez avec le bouton");
    await panel.getByTestId("assistant-confirm-pause").click();
    await expect(panel.getByTestId("assistant-message").last()).toContainText("C'est fait");
    await expect(panel.getByTestId("assistant-confirm-pause")).toHaveCount(0);
    await gotoApp(page, "/app/automatisation");
    await expect(page.getByRole("button", { name: "Reprendre les automatisations" }).first()).toBeVisible();
  });

  test("palette ⌘K / Ctrl+K : écrire ce qu'on veut faire, Entrée le fait ; raccourcis « g » et « ? »", async ({ page }) => {
    test.skip(isMobile(page), "raccourcis clavier : ordinateur seulement");
    await openDemo(page);
    // Le bouton du menu affiche la touche de cet ordinateur (Ctrl sous Linux et Windows, ⌘ sur Mac).
    await expect(page.getByTestId("open-command-palette")).toContainText(/Ctrl\+K|⌘K/);
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByTestId("command-palette");
    await expect(palette).toBeVisible();
    await expect(palette.getByTestId("command-item-q-sell")).toBeVisible();
    await page.getByTestId("command-input").fill("vendre des baskets Nike pointure 42");
    const action = palette.getByTestId("command-item-action");
    await expect(action).toContainText("Ouvrir Selio Studio");
    await expect(action).toContainText("Marque : Nike");
    await page.keyboard.press("Enter");
    await page.waitForURL((u) => u.pathname === "/studio");
    await expect(page.getByTestId("studio-prefilled")).toContainText("Taille 42");
    await expect(palette).toBeHidden();
    // Une page par son nom, au clavier (flèches puis Entrée).
    await page.getByTestId("open-command-palette").click();
    await page.getByTestId("command-input").fill("comptabilité");
    // La première page trouvée est déjà choisie ; ↓ puis ↑ y reviennent ; Entrée l'ouvre.
    await expect(palette.getByRole("option", { name: /Comptabilité/ }).first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await expect(palette.getByRole("option", { name: /Comptabilité/ }).first()).toHaveAttribute("aria-selected", "false");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await page.waitForURL((u) => u.pathname === "/app/comptabilite");
    // « g » puis « m » : la messagerie.
    await page.locator("main").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("g");
    await page.keyboard.press("m");
    await page.waitForURL((u) => u.pathname === "/app/messages");
    // « ? » : la liste des raccourcis, avec la bonne touche.
    await page.keyboard.press("?");
    await expect(page.getByTestId("shortcuts-help")).toContainText(/Ctrl\+K|⌘K/);
    await page.keyboard.press("Escape");
    // Pas de raccourci d'une touche pendant la saisie.
    await gotoApp(page, "/app/messages");
    await page.getByLabel("Rechercher une conversation").fill("g");
    await page.keyboard.press("m");
    expect(new URL(page.url()).pathname).toBe("/app/messages");
  });

  test("photos glissées sur n'importe quelle page (Explorateur, Finder) : Studio s'ouvre avec elles", async ({ page }) => {
    test.skip(isMobile(page), "glisser-déposer : ordinateur seulement");
    await openDemo(page);
    await gotoApp(page, "/app/orders");
    await page.evaluate(async () => {
      const c = document.createElement("canvas");
      c.width = 96; c.height = 96;
      const g = c.getContext("2d")!;
      g.fillStyle = "#4a5fa8"; g.fillRect(0, 0, 96, 96);
      const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/jpeg"));
      const dt = new DataTransfer();
      dt.items.add(new File([blob], "veste-face.jpg", { type: "image/jpeg" }));
      const target = document.querySelector("main")!;
      for (const type of ["dragenter", "dragover"]) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    });
    await expect(page.getByTestId("global-photo-drop")).toBeVisible();
    await page.evaluate(async () => {
      const c = document.createElement("canvas");
      c.width = 96; c.height = 96;
      c.getContext("2d")!.fillRect(0, 0, 96, 96);
      const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/jpeg"));
      const dt = new DataTransfer();
      dt.items.add(new File([blob], "veste-face.jpg", { type: "image/jpeg" }));
      document.querySelector("main")!.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    });
    await page.waitForURL((u) => u.pathname === "/studio");
    await expect(page.getByRole("heading", { name: /^Photos/ })).toContainText("1/400");
    await expect(page.getByTestId("global-photo-drop")).toHaveCount(0);
  });
});
