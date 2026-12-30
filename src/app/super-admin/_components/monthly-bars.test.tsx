import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { monthLabel } from "../_lib/format";
import { MonthlyBars } from "./monthly-bars";

const points = [
  { month: "2026-10", value: 0, display: "₹0" },
  { month: "2026-11", value: 1498, display: "₹1,498" },
  { month: "2026-12", value: 2996, display: "₹2,996" },
];

const chart = () =>
  render(
    <MonthlyBars title="Revenue invoiced per month" points={points} summary="₹4,494 in 3 months" />,
  );

describe("MonthlyBars", () => {
  it("labels months", () => {
    expect(monthLabel("2026-12")).toBe("Dec 2026");
    expect(monthLabel("2027-01")).toBe("Jan 2027");
  });

  it("names the series and shows the summary until a month is hovered", () => {
    const { container } = chart();
    expect(container.querySelector("figcaption")?.textContent).toContain(
      "Revenue invoiced per month",
    );
    expect(screen.getByText("₹4,494 in 3 months")).toBeTruthy();
    const columns = container.querySelectorAll("figure > div[aria-hidden]:first-of-type > div");
    expect(columns).toHaveLength(3);
    fireEvent.mouseEnter(columns[1]);
    expect(screen.getByText("Nov 2026: ₹1,498")).toBeTruthy();
    fireEvent.mouseLeave(columns[1].parentElement!);
    expect(screen.getByText("₹4,494 in 3 months")).toBeTruthy();
  });

  it("scales bars to the largest month and draws none at zero or below", () => {
    const { container } = render(
      <MonthlyBars
        title="Revenue"
        points={[...points, { month: "2027-01", value: -50, display: "−₹50" }]}
        summary=""
      />,
    );
    const bars = container.querySelectorAll<HTMLElement>(".bg-primary");
    expect(bars[0].style.height).toBe("0px");
    expect(bars[1].style.height).toBe("50%");
    expect(bars[2].style.height).toBe("100%");
    expect(bars[3].style.height).toBe("0px");
  });

  it("has a table for screen readers", () => {
    chart();
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(within(table).getByText("₹2,996")).toBeTruthy();
    expect(within(table).getByText("Oct 2026")).toBeTruthy();
  });
});
