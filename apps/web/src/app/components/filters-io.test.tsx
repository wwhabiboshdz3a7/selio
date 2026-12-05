import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { RouterProvider, createMemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { strToU8, zipSync } from "fflate";
import { ToastProvider } from "@selio/ui";
import type { Plan } from "@selio/contracts";
import { DataProvider, getDemoClient, queryClient } from "../../lib/data/provider";
import { RequireSession } from "../layout";
import BotSearches from "../pages/bot/BotSearches";
import TrackFilters from "../pages/track/Filters";
import Migration from "../pages/settings/Migration";

/**
 * Listes de filtres pensées pour 300 filtres et plus (Selio Bot › Recherches, Selio Track › Filtres suivis),
 * import avec aperçu puis confirmation, et archive ZIP de la migration (démonstration : mêmes fonctions de
 * lecture que le serveur). Les archives sont fabriquées dans le test.
 */
beforeAll(() => {
  const proto = HTMLDialogElement.prototype as HTMLDialogElement & { showModal: () => void; close: () => void };
  if (typeof proto.showModal !== "function") proto.showModal = function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
  if (typeof proto.close !== "function") proto.close = function (this: HTMLDialogElement) { this.removeAttribute("open"); };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function demo(plan?: Plan) {
  const client = getDemoClient();
  await client.resetDemo();
  await client.login({ email: "marie@demo.selio.local", password: "demo" });
  if (plan) await client.adminSetPlan((await client.getSession())!.org.id, plan);
  queryClient.clear();
  return client;
}

function mount(path: string, element: ReactNode) {
  const router = createMemoryRouter([{ path, element: <RequireSession>{element}</RequireSession> }, { path: "*", element: <p>autre page</p> }], { initialEntries: [path] });
  render(<DataProvider forceMode="demo"><ToastProvider><RouterProvider router={router} /></ToastProvider></DataProvider>);
}

const upload = (input: HTMLElement, name: string, content: string | Uint8Array, type: string) => fireEvent.change(input, { target: { files: [new File([typeof content === "string" ? content : (new Uint8Array(content).buffer as ArrayBuffer)], name, { type })] } });

describe("Selio Bot › Recherches : 300 recherches et plus", () => {
  it("pagination par 50, recherche, puces, tout sélectionner puis mise en pause groupée, état vide clair", async () => {
    const client = await demo();
    const before = (await client.listSearches()).length;
    const csv = "nom;mots_cles;prix_max\n" + Array.from({ length: 320 }, (_, i) => `Lot ${i};article${i};${10 + (i % 30)}`).join("\n");
    expect((await client.importFilters({ content: csv })).created.bot).toBe(320);
    mount("/bot/recherches", <BotSearches />);
    const list = await screen.findByRole("list", { name: "Recherches" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(50);
    expect(screen.getByText(`1–50 sur ${320 + before}`)).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Rechercher dans les recherches" }), { target: { value: "article317" } });
    await waitFor(() => expect(within(screen.getByRole("list", { name: "Recherches" })).getAllByRole("listitem").length).toBe(1));
    fireEvent.change(screen.getByRole("textbox", { name: "Rechercher dans les recherches" }), { target: { value: "" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Tout sélectionner" }));
    fireEvent.click(await within(screen.getByRole("toolbar", { name: "Actions groupées" })).findByRole("button", { name: "Mettre en pause" }));
    await waitFor(async () => expect((await client.listSearches()).every((s) => !s.enabled)).toBe(true));
    fireEvent.change(screen.getByRole("textbox", { name: "Rechercher dans les recherches" }), { target: { value: "introuvable-xyz" } });
    expect(await screen.findByText("Aucune recherche ne correspond")).toBeTruthy();
  });

  it("import : aperçu ligne par ligne (prêt, erreur, doublon), rien n'est créé avant la confirmation", async () => {
    const client = await demo();
    const before = (await client.listSearches()).length;
    mount("/bot/recherches", <BotSearches />);
    fireEvent.click(await screen.findByRole("button", { name: "Importer" }));
    const csv = "Nom;URL;Taille\nNike;https://www.vinted.fr/catalog?search_text=nike&price_to=30;42\nVide;;\nNike bis;https://www.vinted.fr/catalog?search_text=NIKE&price_to=30;42\n";
    upload(screen.getByLabelText("Fichier de filtres à importer"), "alertes.csv", csv, "text/csv");
    expect(await screen.findByText(/filtre\(s\) reconnu\(s\)/)).toBeTruthy();
    expect(screen.getByText(/Aucun critère reconnu/)).toBeTruthy();
    expect(screen.getByText(/Mêmes critères que la ligne 2/)).toBeTruthy();
    expect((await client.listSearches()).length).toBe(before);
    fireEvent.click(screen.getByRole("button", { name: "Importer 1 filtre(s)" }));
    await waitFor(async () => expect((await client.listSearches()).length).toBe(before + 1));
    expect((await client.listSearches()).find((s) => s.name === "Nike")!.criteria).toMatchObject({ keywords: ["nike"], sizes: ["42"], maxPriceCents: 3000 });
  });
});

describe("Selio Track › Filtres suivis", () => {
  it("barre de recherche, sélection et pause groupée ; import refusé au-delà de la limite de l'offre (Pro : 5)", async () => {
    const client = await demo("pro");
    mount("/track/filtres", <TrackFilters />);
    expect(await screen.findByRole("textbox", { name: "Rechercher dans les filtres" })).toBeTruthy();
    const ids = (await client.trackFilters()).map((f) => f.id);
    if (ids.length > 0) {
      fireEvent.click(await screen.findByRole("checkbox", { name: "Tout sélectionner" }));
      fireEvent.click(await within(screen.getByRole("toolbar", { name: "Actions groupées" })).findByRole("button", { name: "Mettre en pause" }));
      await waitFor(async () => expect((await client.trackFilters()).every((f) => !f.enabled)).toBe(true));
    }
    const preview = await client.previewFiltersImport({ content: "cible;mots_cles\n" + Array.from({ length: 8 }, (_, i) => `track;pull${i}`).join("\n") });
    expect(preview.counts.ready + preview.counts.overQuota).toBe(8);
    expect(preview.counts.ready).toBe(Math.max(0, 5 - ids.length));
  });
});

describe("Paramètres › Migration : dossier ZIP d'un autre outil", () => {
  it("liste ce qui est reconnu fichier par fichier, puis importe les recherches après confirmation", async () => {
    const client = await demo();
    const before = (await client.listSearches()).length;
    mount("/app/settings/migration", <Migration />);
    fireEvent.click(await screen.findByRole("radio", { name: "Fichiers ou dossier" }));
    const zip = zipSync({
      "Export/recherches.csv": strToU8("Nom;URL\nAdidas;https://www.vinted.fr/catalog?search_text=adidas&price_to=20\n"),
      "Export/reglages.txt": strToU8("Remise max : 25 %\n"),
      "Export/photo.jpg": new Uint8Array([0xff, 0xd8]),
      "Export/notes.pdf": strToU8("%PDF"),
    });
    upload(screen.getByLabelText("Fichiers ou dossier exportés par l'autre outil"), "export.zip", zip, "application/zip");
    const analyse = screen.getByRole("button", { name: "Analyser les fichiers" });
    await waitFor(() => expect((analyse as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(analyse);
    const report = await screen.findByRole("region", { name: "Contenu de l'archive" });
    expect(within(report).getByText("Export/notes.pdf")).toBeTruthy();
    expect(within(report).getByText("Non reconnu")).toBeTruthy();
    expect(within(report).getByText("Image (non lue)")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Correspondance ancien → nouveau" })).toBeTruthy();
    fireEvent.click(within(report).getByRole("button", { name: "Importer 1 filtre(s)" }));
    await waitFor(async () => expect((await client.listSearches()).length).toBe(before + 1));
    const zipNot = new TextEncoder().encode("MZ pas une archive");
    upload(screen.getByLabelText("Fichiers ou dossier exportés par l'autre outil"), "faux.zip", zipNot, "application/zip");
    await expect(client.importMigrationZip({ contentBase64: btoa("MZ pas une archive") })).rejects.toMatchObject({ code: "zip_refused" });
  });
});

describe("Import de fichiers ET de dossiers, de tout type", () => {
  it("Migration : un dossier entier (plusieurs fichiers de tout type) est rangé dans une archive puis analysé", async () => {
    await demo();
    mount("/app/settings/migration", <Migration />);
    fireEvent.click(await screen.findByRole("radio", { name: "Fichiers ou dossier" }));
    const folder = screen.getByLabelText("Importer un dossier entier");
    fireEvent.change(folder, { target: { files: [
      new File(["Nom;URL\nAdidas;https://www.vinted.fr/catalog?search_text=adidas&price_to=20\n"], "recherches.csv", { type: "text/csv" }),
      new File(["Remise max : 25 %\n"], "bilan.bleam", { type: "" }),
      new File([new Uint8Array([0xff, 0xd8, 0xff])], "photo.jpg", { type: "image/jpeg" }),
      new File(["x"], ".DS_Store", { type: "" }),
    ] } });
    expect(await screen.findByText(/1 fichier laissé de côté/)).toBeTruthy();
    const analyse = screen.getByRole("button", { name: "Analyser les fichiers" });
    await waitFor(() => expect((analyse as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(analyse);
    const report = await screen.findByRole("region", { name: "Contenu de l'archive" });
    expect(within(report).getByText("recherches.csv")).toBeTruthy();
    expect(within(report).getByText("bilan.bleam")).toBeTruthy();
  });

  it("import de filtres : plusieurs fichiers d'un coup, un aperçu par fichier, les images laissées de côté", async () => {
    await demo();
    mount("/bot/recherches", <BotSearches />);
    fireEvent.click(await screen.findByRole("button", { name: "Importer" }));
    fireEvent.change(screen.getByLabelText("Fichier de filtres à importer"), { target: { files: [
      new File(["nom;mots_cles;prix_max\nA;nike;20\n"], "a.csv", { type: "text/csv" }),
      new File(["nom;mots_cles;prix_max\nB;adidas;25\n"], "b.txt", { type: "text/plain" }),
      new File([new Uint8Array([0x89, 0x50])], "c.png", { type: "image/png" }),
    ] } });
    expect(await screen.findByText("a.csv")).toBeTruthy();
    expect(await screen.findByText("b.txt")).toBeTruthy();
    expect(screen.getByText(/1 fichier laissé de côté/)).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Importer 2 filtre(s)" })).toBeTruthy();
  });
});
