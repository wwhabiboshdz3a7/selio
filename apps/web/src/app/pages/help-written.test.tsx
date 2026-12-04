import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { HELP_FILIALES, HELP_OVERVIEW_ID, helpEntries, helpFilialeOf } from "@selio/domain/help";
import HelpWritten from "./HelpWritten";

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(cleanup);

const mount = (path = "/app/aide-ecrite") => render(<MemoryRouter initialEntries={[path]}><HelpWritten /></MemoryRouter>);

describe("Aide écrite (page séparée de la page Aide)", () => {
  it("toutes les questions, rangées par filiale, chacune avec son ancre ; « Comment comprendre tout ça ? » en premier", () => {
    mount();
    const articles = document.querySelectorAll("article");
    expect(articles).toHaveLength(helpEntries().length);
    expect(articles[0]!.id).toBe(HELP_OVERVIEW_ID);
    expect(within(articles[0] as HTMLElement).getByRole("heading", { level: 3 }).textContent).toMatch(/Comment comprendre tout ça/);
    for (const f of HELP_FILIALES) expect(screen.getByRole("heading", { level: 2, name: f.title })).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Selio Manager", "Selio Studio", "Selio Track", "Selio Bot", "Selio Cloud", "Compte, équipe et données", "Extension", "Bêta et paiement"]);
    for (const e of helpEntries()) expect(document.getElementById(e.id), e.id).toBeTruthy();
  });

  it("la vidéo de présentation est une vraie capture de la démonstration (servie depuis /tutos/), aucune vidéo externe", () => {
    mount();
    expect(screen.getByTestId("help-video-overview").querySelector("source")?.getAttribute("src")).toBe("/tutos/tuto-tout-connecter.mp4");
    expect(screen.getByTestId("help-video-overview").textContent).toMatch(/démonstration de Selio/);
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("recherche : ne garde que les réponses qui correspondent", () => {
    mount();
    fireEvent.change(screen.getByLabelText("Chercher dans l'aide écrite"), { target: { value: "favoris" } });
    expect(screen.getByTestId("help-written-count").textContent).toMatch(/réponse/);
    expect(document.getElementById("messages-favoris")).toBeTruthy();
    expect(document.querySelectorAll("article").length).toBeLessThan(helpEntries().length);
    fireEvent.change(screen.getByLabelText("Chercher dans l'aide écrite"), { target: { value: "zzzqqq" } });
    expect(screen.getByTestId("help-written-count").textContent).toMatch(/Aucune réponse/);
  });

  it("chaque filiale a au moins une question ; Cloud, Extension et Bêta ont les leurs", () => {
    for (const f of HELP_FILIALES) expect(helpEntries().filter((e) => helpFilialeOf(e) === f.id).length, f.id).toBeGreaterThan(0);
    expect(helpFilialeOf({ id: "rythme-ajuste", categoryId: "automatisation" })).toBe("cloud");
    expect(helpFilialeOf({ id: "installer-extension", categoryId: "comptes" })).toBe("extension");
    expect(helpFilialeOf({ id: "beta-selio", categoryId: "tarifs" })).toBe("beta-paiement");
  });
});
