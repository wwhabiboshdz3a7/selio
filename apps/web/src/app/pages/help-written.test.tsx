import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { HELP_FILIALES, HELP_OVERVIEW_ID, HELP_THEMES, helpEntries, helpEntryById, helpFilialeOf, helpReadingMinutes, helpThemeOf, relatedHelpEntries } from "@selio/domain/help";
import { ASK_ASSISTANT_EVENT } from "../components/AssistantLauncher";
import HelpWritten from "./HelpWritten";

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(cleanup);

const mount = (path = "/app/aide-ecrite") => render(<MemoryRouter initialEntries={[path]}><HelpWritten /></MemoryRouter>);

describe("Aide écrite (page séparée de la page Aide)", () => {
  it("toutes les questions, rangées par thème, chacune avec son ancre ; « Comment comprendre tout ça ? » en premier", () => {
    mount();
    const articles = document.querySelectorAll("article");
    expect(articles).toHaveLength(helpEntries().length);
    expect(articles[0]!.id).toBe(HELP_OVERVIEW_ID);
    expect(within(articles[0] as HTMLElement).getByRole("heading", { level: 3 }).textContent).toMatch(/Comment comprendre tout ça/);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Démarrer", "Installation", "Fonctionnalités", "Ventes et compta", "Assistant IA", "Dépannage", "Abonnement et compte"]);
    // Nombre de guides par thème, dans le menu.
    for (const t of HELP_THEMES) expect(screen.getByTestId(`help-theme-count-${t.id}`).textContent).toBe(`(${helpEntries().filter((e) => e.id !== HELP_OVERVIEW_ID && helpThemeOf(e) === t.id).length})`);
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

  it("chaque guide : temps de lecture (200 mots/min, 1 min au moins), questions liées du même thème, vidéo quand il y en a une", () => {
    mount();
    expect(screen.getAllByTestId("help-reading-time")).toHaveLength(helpEntries().length);
    expect(helpReadingMinutes({ question: "Court ?", answer: "Oui." })).toBe(1);
    expect(helpReadingMinutes({ question: "q", answer: Array.from({ length: 401 }, () => "mot").join(" ") })).toBe(3);
    for (const e of helpEntries()) for (const r of relatedHelpEntries(e)) {
      expect(helpThemeOf(r), `${e.id} → ${r.id}`).toBe(helpThemeOf(e));
      expect(r.id).not.toBe(e.id);
    }
    const nego = document.getElementById("tuto-negociation-ia")!;
    expect(within(nego).getByText("Questions liées")).toBeTruthy();
    expect(within(nego).getByTestId("motion-button-negociation-ia")).toBeTruthy();
    expect(within(document.getElementById("messages-favoris")!).getByTestId("help-entry-video").querySelector("source")?.getAttribute("src")).toBe("/tutos/messages-favoris.mp4");
    // Vidéo liée au thème, réutilisée depuis le registre des animations.
    expect(within(document.getElementById("theme-demarrer")!).getAllByTestId("motion-button-selio-en-30-secondes").length).toBeGreaterThan(0);
  });

  it("thèmes : chaque thème a des guides ; quelques rangements attendus", () => {
    for (const t of HELP_THEMES) expect(helpEntries().filter((e) => helpThemeOf(e) === t.id).length, t.id).toBeGreaterThan(0);
    expect(helpThemeOf(helpEntryById("installer-extension")!)).toBe("installation");
    expect(helpThemeOf(helpEntryById("statut-compte-extension")!)).toBe("depannage");
    expect(helpThemeOf(helpEntryById("livre-des-recettes")!)).toBe("ventes-compta");
    expect(helpThemeOf(helpEntryById("role-ia")!)).toBe("assistant-ia");
    expect(helpThemeOf(helpEntryById("paiement")!)).toBe("abonnement-compte");
  });

  it("« Demander à l'assistant » ouvre l'assistant avec la question du guide (pré-remplie, pas envoyée)", () => {
    mount();
    const seen: unknown[] = [];
    const on = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener(ASK_ASSISTANT_EVENT, on);
    const article = document.getElementById("calcul-marge")!;
    fireEvent.click(within(article).getByRole("button", { name: "Demander à l'assistant" }));
    window.removeEventListener(ASK_ASSISTANT_EVENT, on);
    expect(seen).toEqual([{ question: helpEntryById("calcul-marge")!.question, web: false, send: false }]);
  });

  it("chaque filiale a au moins une question ; Cloud, Extension et Bêta ont les leurs", () => {
    for (const f of HELP_FILIALES) expect(helpEntries().filter((e) => helpFilialeOf(e) === f.id).length, f.id).toBeGreaterThan(0);
    expect(helpFilialeOf({ id: "rythme-ajuste", categoryId: "automatisation" })).toBe("cloud");
    expect(helpFilialeOf({ id: "installer-extension", categoryId: "comptes" })).toBe("extension");
    expect(helpFilialeOf({ id: "beta-selio", categoryId: "tarifs" })).toBe("beta-paiement");
  });
});
