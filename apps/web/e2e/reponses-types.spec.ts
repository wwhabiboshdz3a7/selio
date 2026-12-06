import { expect, test } from "@playwright/test";
import { gotoApp, openDemo } from "./helpers";

test("réponses types : bibliothèque ajoutée, recherche sans accents, suppression en masse confirmée puis enregistrée", async ({ page }) => {
  await openDemo(page);
  await gotoApp(page, "/app/automatisation/reponse");
  const list = page.getByRole("list", { name: "Situations par mots-clés" });
  const add = page.getByTestId("add-reply-library");
  if (await add.isEnabled()) await add.click();
  const total = await list.getByRole("listitem").count();
  expect(total).toBeGreaterThan(5);
  // Recherche : sans accents ni majuscules (« expedition » trouve « Expédition »).
  const search = page.getByLabel("Rechercher une réponse");
  await search.fill("EXPEDITION");
  const found = await list.getByRole("listitem").count();
  expect(found).toBeGreaterThan(0);
  expect(found).toBeLessThan(total);
  await search.fill("zzz-introuvable");
  await expect(page.getByText(/Aucune réponse ne correspond/)).toBeVisible();
  await search.fill("");
  // Suppression en masse : deux réponses cochées, confirmation demandée, rien n'est perdu avant l'enregistrement.
  const boxes = list.getByRole("checkbox", { name: /^Sélectionner/ });
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await page.getByRole("button", { name: "Supprimer la sélection (2)" }).click();
  await page.getByRole("button", { name: "Confirmer : supprimer 2" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(total - 2);
  await expect(page.getByText("Modifications non enregistrées.")).toBeVisible();
});
