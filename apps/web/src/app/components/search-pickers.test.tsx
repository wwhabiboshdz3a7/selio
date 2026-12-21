import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

afterEach(cleanup);
import { BrandPicker, CategoryPicker } from "./search-pickers";

describe("filtres comme sur Vinted", () => {
  it("marques : « ZAR » ne laisse que Zara, Entrée l'ajoute", () => {
    const onChange = vi.fn();
    render(<BrandPicker value={[]} onChange={onChange} />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "Z" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Zadig & Voltaire", "Zara"]);
    fireEvent.change(input, { target: { value: "ZAR" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Zara"]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(["Zara"]);
  });

  it("catégories : Hommes est cliquable et propose Joggings", () => {
    const onChange = vi.fn();
    const { rerender } = render(<CategoryPicker categories={[]} subcategory={undefined} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Hommes" }));
    expect(onChange).toHaveBeenCalledWith({ categories: ["men"], subcategory: undefined });
    rerender(<CategoryPicker categories={["men"]} subcategory={undefined} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Joggings" }));
    expect(onChange).toHaveBeenLastCalledWith({ categories: ["men"], subcategory: "jogging" });
  });
});
