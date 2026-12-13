import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@selio/ui";
import type { Plan } from "@selio/contracts";
import { isGenerated } from "@selio/domain";
import { DataProvider, getDemoClient, queryClient } from "../../lib/data/provider";
import { RequireSession } from "../layout";
import Hub from "./pages/Hub";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("accueil central des espaces", () => {
  it("présente Selio et ses filiales, leur état et des chiffres tirés des données de la démo", async () => {
    const client = getDemoClient();
    await client.resetDemo();
    await client.login({ email: "marie@demo.selio.local", password: "demo" });
    queryClient.clear();
    const items = (await client.listItems({ pageSize: 200 })).items;
    const generated = items.filter(isGenerated);
    const router = createMemoryRouter([{ path: "/app/espaces", element: <RequireSession><Hub /></RequireSession> }], { initialEntries: ["/app/espaces"] });
    render(
      <DataProvider forceMode="demo">
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </DataProvider>,
    );

    expect(await screen.findByRole("heading", { name: "Selio et ses filiales" })).toBeTruthy();
    const card = (name: string) => screen.getByRole("article", { name });
    // Les cinq filiales, dans l'ordre officiel, puis Selio Cloud et Selio Agent, intégrés à Selio Manager.
    expect(screen.getAllByRole("article").map((a) => a.querySelector("h2, h3")?.textContent)).toEqual(["Selio Manager", "Selio Studio", "Selio Track", "Selio Bot", "Selio Compte", "Selio Cloud", "Selio Agent"]);
    expect(screen.getAllByText(/^Filiale \d$/).map((e) => e.textContent)).toEqual(["Filiale 1", "Filiale 2", "Filiale 3", "Filiale 4", "Filiale 5"]);
    expect(screen.queryByRole("article", { name: "Selio Global" })).toBeNull();
    expect(screen.queryByText("Selio Agents")).toBeNull();
    expect(screen.queryByText("Selio Comptes")).toBeNull();
    // Selio Manager : ses fonctionnalités intégrées sous sa carte.
    const integrated = within(card("Selio Manager")).getByRole("group", { name: "Intégrés à Selio Manager" });
    expect(within(integrated).getByRole("link", { name: "Selio Cloud" }).getAttribute("href")).toBe("/cloud");
    expect(within(integrated).getByRole("link", { name: "Selio Agent" }).getAttribute("href")).toBe("/agents");
    expect(screen.getByRole("heading", { name: "Intégrés à Selio Manager", level: 2 })).toBeTruthy();
    // États honnêtes.
    expect(within(card("Selio Manager")).getByText("Disponible")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ouvrir Selio Manager" }).textContent).toContain("Ouvrir Selio Manager");
    expect(within(card("Selio Agent")).getAllByText("Aperçu").length).toBeGreaterThan(0);
    // Track et Cloud ouverts (D97) : « Disponible ».
    expect(within(card("Selio Track")).getByText("Disponible")).toBeTruthy();
    // Selio Bot : recherche et achat d'articles, inclus selon le forfait, achat automatique fermé.
    const bot = card("Selio Bot");
    expect(within(bot).getByText("Disponible")).toBeTruthy();
    expect(within(bot).getByText("Recherche et achat d'articles")).toBeTruthy();
    expect(within(bot).getByText(/inclus selon votre forfait/)).toBeTruthy();
    expect((await within(bot).findByText("Achat automatique")).nextElementSibling?.textContent).toBe("Fermé");
    expect(screen.getByRole("link", { name: "Ouvrir Selio Bot" }).getAttribute("href")).toBe("/bot");
    // Selio Compte : services liés aux comptes, devis, avec l'avancement de la checklist.
    const compte = card("Selio Compte");
    expect(within(compte).getByText("Disponible")).toBeTruthy();
    expect(within(compte).getByText("Services liés aux comptes et accompagnement")).toBeTruthy();
    expect(within(compte).getByText("Checklist").nextElementSibling?.textContent).toMatch(/^0\/\d+$/);
    expect(within(compte).getByRole("link", { name: "Demander un devis" }).getAttribute("href")).toBe("/contact?sujet=compte");
    // Selio Cloud : disponible, avec ses chiffres (comptes de la démonstration) et l'état de l'accord.
    const cloud = card("Selio Cloud");
    expect(within(cloud).getAllByText("Disponible").length).toBeGreaterThan(0);
    expect((await within(cloud).findByText("Comptes Cloud")).nextElementSibling?.textContent).toBe("2");
    expect(await within(cloud).findByText("Accord à donner avant toute action")).toBeTruthy();
    expect(within(card("Selio Agent")).getAllByText(/fictives|exemples fictifs/).length).toBeGreaterThan(0);
    // Studio : nombre d'annonces générées calculé depuis l'état de la démo, et leurs vignettes.
    const studio = card("Selio Studio");
    const figure = await within(studio).findByText("Annonces générées");
    expect(figure.nextElementSibling?.textContent).toBe(String(generated.length));
    expect(within(studio).getByRole("list", { name: "Dernières annonces générées" }).children.length).toBe(Math.min(5, generated.length));
    // Chaque filiale s'ouvre depuis sa carte.
    expect(screen.getByRole("link", { name: "Ouvrir Selio Agent" }).getAttribute("href")).toBe("/agents");
    expect(screen.getByRole("link", { name: "Ouvrir Selio Cloud" }).getAttribute("href")).toBe("/cloud");
    expect(screen.getByRole("link", { name: "Ouvrir Selio Track" }).getAttribute("href")).toBe("/track");
    expect(screen.getByRole("link", { name: "Ouvrir Selio Compte" }).getAttribute("href")).toBe("/comptes");
    // Accueil et accès : la démonstration est en essai Pro, les cinq filiales sont actives, sans cadenas.
    expect(screen.getByRole("heading", { level: 1, name: "Bonjour Marie, bienvenue dans Selio" })).toBeTruthy();
    expect((await screen.findByTestId("hub-access-summary")).textContent).toBe("Vous avez accès à 5 filiales sur 5");
    expect(screen.getByText(/avec votre offre Pro \(essai\)/)).toBeTruthy();
    expect(document.querySelector("[data-locked]")).toBeNull();
    // Chaque filiale s'ouvre seule dans un nouvel onglet (écran à elle).
    const tab = screen.getByRole("link", { name: "Ouvrir Selio Track dans un nouvel onglet" });
    expect(tab.getAttribute("href")).toBe("/filiale/track");
    expect(tab.getAttribute("target")).toBe("_blank");
    expect(tab.getAttribute("rel")).toContain("noopener");
    expect(screen.getByRole("link", { name: "Ouvrir Selio Manager dans un nouvel onglet" }).getAttribute("href")).toBe("/filiale/manager");
    expect(screen.getByRole("link", { name: "Ouvrir Selio Compte dans un nouvel onglet" }).getAttribute("href")).toBe("/filiale/compte");
    // Selio Cloud et Selio Agent ne sont pas des filiales : ni « − », ni onglet à part.
    expect(within(card("Selio Cloud")).queryByRole("button", { name: /Retirer/ })).toBeNull();
  });
});

/** Démonstration fraîche (offre au choix) et hub monté avec une page « ailleurs » pour suivre la navigation. */
async function mountHub(plan?: Plan) {
  const client = getDemoClient();
  await client.resetDemo();
  await client.login({ email: "marie@demo.selio.local", password: "demo" });
  if (plan) await client.adminSetPlan((await client.getSession())!.org.id, plan);
  queryClient.clear();
  const router = createMemoryRouter([
    { path: "/app/espaces", element: <RequireSession><Hub /></RequireSession> },
    { path: "*", element: <p data-testid="ailleurs">ailleurs</p> },
  ], { initialEntries: ["/app/espaces"] });
  render(
    <DataProvider forceMode="demo">
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </DataProvider>,
  );
  await screen.findByTestId("hub-access-summary");
  return { client, router };
}

describe("hub : recherche, « + / − » et cadenas", () => {
  it("recherche au clavier : « Selio Track » retrouve les filiales, ↓ puis Entrée ouvre, Échap efface", async () => {
    const { router } = await mountHub();
    const box = screen.getByRole("combobox", { name: "Rechercher une filiale ou une page" });
    fireEvent.change(box, { target: { value: "Selio Track" } });
    const options = within(screen.getByRole("listbox", { name: "Résultats de la recherche" })).getAllByRole("option");
    expect(options.slice(0, 5).map((o) => o.textContent)).toEqual([
      expect.stringContaining("Selio Track"), expect.stringContaining("Selio Manager"), expect.stringContaining("Selio Studio"), expect.stringContaining("Selio Bot"), expect.stringContaining("Selio Compte"),
    ]);
    expect(options[0]!.getAttribute("aria-selected")).toBe("true");
    expect(box.getAttribute("aria-activedescendant")).toBe(options[0]!.id);
    // Échap efface la recherche.
    fireEvent.keyDown(box, { key: "Escape" });
    expect((box as HTMLInputElement).value).toBe("");
    expect(screen.queryByRole("listbox")).toBeNull();
    // « achat » → Selio Bot en tête ; ↓ passe au résultat suivant, ↑ revient, Entrée ouvre Selio Bot.
    fireEvent.change(box, { target: { value: "achat" } });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(within(screen.getByRole("listbox")).getAllByRole("option")[1]!.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByTestId("ailleurs")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/bot");
  });

  it("« − » retire une filiale du hub (enregistré pour la personne), « + » la remet ; l'accès n'est pas retiré", async () => {
    const { client } = await mountHub();
    fireEvent.click(screen.getByRole("button", { name: "Retirer Selio Studio de votre hub" }));
    await waitFor(() => expect(screen.queryByRole("article", { name: "Selio Studio" })).toBeNull());
    expect(await screen.findByText("Selio Studio retiré de votre hub")).toBeTruthy();
    await waitFor(async () => expect((await client.getPreferences()).hubHidden).toEqual(["studio"]));
    const removed = screen.getByRole("region", { name: "Retirées de votre hub" });
    expect(within(removed).getByText("Selio Studio")).toBeTruthy();
    // Toujours accessible : le compte reste « 5 sur 5 », et la recherche l'ouvre.
    expect(screen.getByTestId("hub-access-summary").textContent).toBe("Vous avez accès à 5 filiales sur 5");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "studio" } });
    expect(within(screen.getByRole("listbox")).getAllByRole("option")[0]!.getAttribute("aria-disabled")).toBeNull();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    // « + » : de retour, à sa place dans l'ordre officiel.
    fireEvent.click(within(removed).getByRole("button", { name: "Ajouter Selio Studio à votre hub" }));
    await waitFor(() => expect(screen.getAllByRole("article").map((a) => a.querySelector("h2, h3")?.textContent).slice(0, 3)).toEqual(["Selio Manager", "Selio Studio", "Selio Track"]));
    await waitFor(async () => expect((await client.getPreferences()).hubHidden).toBeNull());
    expect(screen.queryByRole("region", { name: "Retirées de votre hub" })).toBeNull();
  });

  it("Starter : 3 filiales sur 5 actives, Studio et Track au cadenas, sans lien ni prix", async () => {
    await mountHub("starter");
    expect(screen.getByTestId("hub-access-summary").textContent).toBe("Vous avez accès à 3 filiales sur 5");
    for (const name of ["Selio Manager", "Selio Bot", "Selio Compte"]) {
      const card = screen.getByRole("article", { name });
      expect(card.hasAttribute("data-locked")).toBe(false);
      expect(within(card).getByRole("link", { name: `Ouvrir ${name}` })).toBeTruthy();
    }
    const locked = screen.getByRole("region", { name: "Avec une offre supérieure" });
    for (const name of ["Selio Studio", "Selio Track"]) {
      const card = within(locked).getByRole("article", { name: `${name} (verrouillée)` });
      expect(card.hasAttribute("data-locked")).toBe(true);
      expect(within(card).getByText("Disponible avec une offre supérieure — bientôt")).toBeTruthy();
      expect(within(card).queryByRole("link")).toBeNull();
      expect(within(card).queryByRole("button")).toBeNull();
      expect(card.textContent).not.toMatch(/€/);
    }
    // La recherche montre le cadenas et n'ouvre pas une filiale verrouillée.
    const box = screen.getByRole("combobox");
    fireEvent.change(box, { target: { value: "tendances" } });
    const first = within(screen.getByRole("listbox")).getAllByRole("option")[0]!;
    expect(first.getAttribute("aria-disabled")).toBe("true");
    expect(first.textContent).toContain("Disponible avec une offre supérieure — bientôt");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(screen.queryByTestId("ailleurs")).toBeNull();
  });
});
