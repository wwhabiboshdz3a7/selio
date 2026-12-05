import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { gotoApp, openDemo } from "./helpers";

// PNG 1×1 valide.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("Studio : importer un dossier entier, de tout type (les photos sont gardées, le reste signalé)", async ({ page }, info) => {
  // Le choix d'un dossier est un geste d'ordinateur : l'émulation de téléphone de Playwright ne le rejoue pas.
  test.skip(info.project.name === "mobile", "Choix de dossier : ordinateur et tablette");
  await openDemo(page);
  await gotoApp(page, "/studio");
  await expect(page.getByTestId("studio-folder")).toBeVisible();
  // Un vrai dossier : deux photos, un fichier de texte, un fichier caché (jamais importé).
  const dir = join(mkdtempSync(join(tmpdir(), "selio-")), "Shooting");
  mkdirSync(dir);
  writeFileSync(join(dir, "IMG_0001.png"), PNG);
  writeFileSync(join(dir, "IMG_0002.png"), PNG);
  writeFileSync(join(dir, "bilan.txt"), "rien");
  writeFileSync(join(dir, ".DS_Store"), "x");
  await page.getByTestId("studio-folder-input").setInputFiles(dir);
  await expect(page.getByText(/1 fichier laissé de côté \(pas des photos\)/)).toBeVisible();
  await expect(page.getByText("2/400")).toBeVisible();
});

test("Migration : « Fichiers ou dossier » à la place de l'archive .zip seule", async ({ page }) => {
  await openDemo(page);
  await gotoApp(page, "/app/settings/migration");
  await page.getByRole("radio", { name: "Fichiers ou dossier" }).click();
  await expect(page.getByTestId("migration-bundle")).toContainText("de tout type");
  await expect(page.getByTestId("migration-bundle-folder")).toBeVisible();
});
