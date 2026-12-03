import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ComingSoon, DecisionCard, SoonBadge, StatCard, Switch } from "./Charte";
import { Field, Toggle } from "./Field";
import { feedbackSoundEnabled, setFeedbackSound } from "../lib/feedback";

describe("charte v3.1", () => {
  it("carte stat : chiffre en gras sur carte encre par défaut", () => {
    const { container } = render(<StatCard label="Ventes" value="1 240 €" delta="+12 %" trend="up" />);
    expect(container.firstElementChild?.getAttribute("data-tone")).toBe("strong");
    expect(screen.getByText("1 240 €").className).toContain("figure");
    expect(screen.getByText("+12 %").className).toContain("text-strong-success");
  });

  it("carte décision : verdict lisible, rôle alerte pour « stop »", () => {
    render(<DecisionCard verdict="stop" title="Prix trop haut" reason="Le marché est entre 20 et 26 €." />);
    expect(screen.getByRole("alert").textContent).toContain("Prix trop haut");
    expect(screen.getByRole("alert").textContent).toContain("À corriger");
  });

  it("interrupteur : état écrit Oui / Non et bascule", () => {
    const onChange = vi.fn();
    const { rerender } = render(<Switch label="Remettre en ligne ?" checked={false} onChange={onChange} sound={false} />);
    expect(screen.getByText("Non")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch"));
    expect(onChange).toHaveBeenCalledWith(true);
    rerender(<Switch label="Remettre en ligne ?" checked onChange={onChange} sound={false} />);
    expect(screen.getByText("Oui")).toBeTruthy();
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
  });

  it("Toggle garde son API et bascule", () => {
    const onChange = vi.fn();
    render(<Toggle label="Option" checked onChange={onChange} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("badge et bloc « Bientôt disponible »", () => {
    render(<><SoonBadge /><ComingSoon title="eBay" /></>);
    expect(screen.getAllByText("Bientôt disponible")).toHaveLength(2);
  });

  it("champ facultatif écrit en clair", () => {
    render(<Field label="Prix de vente" optional>{({ id }) => <input id={id} />}</Field>);
    expect(screen.getByLabelText(/Prix de vente/).id).toBeTruthy();
    expect(screen.getByText("(facultatif)")).toBeTruthy();
  });

  it("le son de validation se coupe et se remet", () => {
    setFeedbackSound(false);
    expect(feedbackSoundEnabled()).toBe(false);
    setFeedbackSound(true);
    expect(feedbackSoundEnabled()).toBe(true);
  });
});
