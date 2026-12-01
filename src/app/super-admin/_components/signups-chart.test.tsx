import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SignupsChart } from "./signups-chart";

const days = [
  { date: "2026-11-29", count: 0 },
  { date: "2026-11-30", count: 2 },
  { date: "2026-12-01", count: 4 },
];

describe("SignupsChart", () => {
  it("names the series and summarises the period", () => {
    const { container } = render(<SignupsChart days={days} />);
    expect(container.querySelector("figcaption")?.textContent).toContain("New businesses per day");
    expect(screen.getByText("Last 3 days · peak 4")).toBeTruthy();
  });

  it("shows the hovered day's value", () => {
    const { container } = render(<SignupsChart days={days} />);
    const columns = container.querySelectorAll("figure > div[aria-hidden]:first-of-type > div");
    expect(columns).toHaveLength(3);
    fireEvent.mouseEnter(columns[1]);
    expect(screen.getByText("30 Nov: 2 sign-ups")).toBeTruthy();
  });

  it("draws no bar for a day without sign-ups", () => {
    const { container } = render(<SignupsChart days={days} />);
    const bars = container.querySelectorAll<HTMLElement>(".bg-primary");
    expect(bars[0].style.height).toBe("0px");
    expect(bars[2].style.height).toBe("100%");
  });

  it("has a table for screen readers", () => {
    render(<SignupsChart days={days} />);
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(within(table).getByText("4")).toBeTruthy();
  });
});
