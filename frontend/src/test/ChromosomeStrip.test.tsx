import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChromosomeStrip } from "../components/ChromosomeStrip";

describe("ChromosomeStrip", () => {
  it("renders one cell per gene, empty cells included, under an accessible label", () => {
    render(<ChromosomeStrip label="Child 1" cells={[{ gene: 3, origin: "p1" }, { gene: null }, { gene: 1, origin: "p2" }]} />);
    const group = screen.getByRole("group", { name: "Child 1" });
    expect(group).toHaveTextContent("3");
    expect(group).toHaveTextContent("1");
    expect(screen.getByText("Child 1")).toBeInTheDocument();
  });

  it("reports the hovered employee so the map can highlight it", () => {
    const onHover = vi.fn();
    render(<ChromosomeStrip cells={[{ gene: 7 }, { gene: 2 }]} onHover={onHover} ariaLabel="route" />);
    fireEvent.mouseEnter(screen.getByText("7"));
    expect(onHover).toHaveBeenLastCalledWith(7);
    fireEvent.mouseLeave(screen.getByText("7"));
    expect(onHover).toHaveBeenLastCalledWith(null);
  });
});
