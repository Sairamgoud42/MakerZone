/**
 * The dashboard's figures (Task 8.2) in a browser-like DOM: the stat tiles'
 * comparisons and the daily chart, its tooltip, keys and table.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StatCard } from "@/components/shared/stat-card";
import type { DashboardDay } from "@/modules/reporting";

import { DailyChart, niceTicks } from "./daily-chart";
import { Delta, moneyFigure } from "./figures";

const days: DashboardDay[] = [
  { date: "2026-12-06", invoiced: 1770, collected: 1000 },
  { date: "2026-12-07", invoiced: 0, collected: 770 },
  { date: "2026-12-08", invoiced: 500, collected: 500 },
];

describe("Delta", () => {
  const text = (props: Parameters<typeof Delta>[0]) => render(<Delta {...props} />).container;

  it("says how much more or less, on what", () => {
    expect(text({ current: 150, previous: 100, comparedWith: "yesterday" }).textContent).toBe(
      "Up 50% on yesterday",
    );
    expect(text({ current: 30, previous: 40, comparedWith: "the 7 days before" }).textContent).toBe(
      "Down 25% on the 7 days before",
    );
    expect(text({ current: 5, previous: 5, comparedWith: "yesterday" }).textContent).toBe(
      "Same as yesterday",
    );
    expect(text({ current: 1001, previous: 1000, comparedWith: "yesterday" }).textContent).toBe(
      "About the same as yesterday",
    );
    expect(text({ current: 3, previous: 0, comparedWith: "yesterday" }).textContent).toBe(
      "Up from 0 yesterday",
    );
  });

  it("colours the arrow by whether the change is good, never the words", () => {
    const arrow = (props: Parameters<typeof Delta>[0]) =>
      text(props).querySelector("svg")!.getAttribute("class") ?? "";
    expect(arrow({ current: 2, previous: 1, comparedWith: "yesterday" })).toContain(
      "text-viz-good",
    );
    expect(
      arrow({ current: 2, previous: 1, comparedWith: "yesterday", upIsGood: false }),
    ).toContain("text-viz-critical");
    expect(arrow({ current: 1, previous: 2, comparedWith: "yesterday" })).toContain(
      "text-viz-critical",
    );
    expect(arrow({ current: 1, previous: 1, comparedWith: "yesterday" })).not.toContain("viz");
  });
});

describe("StatCard and moneyFigure", () => {
  it("shows rupees in full under a lakh and compact above, exact for screen readers", () => {
    expect(moneyFigure(45_600, "INR")).toBe("₹45,600");
    expect(moneyFigure(1_234_567, "INR")).toBe("₹12.3L");
    const { container } = render(
      <StatCard label="Invoiced" value="₹12.3L" fullValue="₹12,34,567" note="9 invoices" />,
    );
    expect(container.querySelector(".sr-only")?.textContent).toBe("₹12,34,567");
    expect(container.querySelector("[aria-hidden]")?.textContent).toBe("₹12.3L");
    expect(container.textContent).toContain("9 invoices");
  });
});

describe("niceTicks", () => {
  it("steps from 0 in round numbers past the largest value", () => {
    expect(niceTicks(1770)).toEqual([0, 500, 1000, 1500, 2000]);
    expect(niceTicks(90_000)).toEqual([0, 25_000, 50_000, 75_000, 100_000]);
    expect(niceTicks(0)).toEqual([0]);
  });
});

describe("DailyChart", () => {
  it("gives each day a column named by its date and amount, and a table of the same", () => {
    render(<DailyChart days={days} currency="INR" />);
    const group = screen.getByRole("group", { name: "Invoiced each day" });
    const columns = within(group).getAllByRole("button");
    expect(columns).toHaveLength(3);
    expect(columns[0]!.getAttribute("aria-label")).toContain("Sun, 6 Dec 2026");
    expect(columns[0]!.getAttribute("aria-label")).toContain("₹1,770 invoiced");

    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(4);
    expect(rows[2]!.textContent).toContain("₹0");
    expect(rows[2]!.textContent).toContain("₹770");
  });

  it("shows the amount on hover and moves with the arrow keys, one tab stop in all", () => {
    render(<DailyChart days={days} currency="INR" />);
    const columns = within(screen.getByRole("group", { name: "Invoiced each day" })).getAllByRole(
      "button",
    );
    expect(columns.map((c) => c.tabIndex)).toEqual([-1, -1, 0]);

    fireEvent.pointerEnter(columns[0]!);
    expect(document.body.textContent).toContain("₹1,770");
    fireEvent.pointerLeave(columns[0]!);

    columns[2]!.focus();
    fireEvent.keyDown(columns[2]!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(columns[1]);
    expect(columns.map((c) => c.tabIndex)).toEqual([-1, 0, -1]);
    fireEvent.keyDown(columns[1]!, { key: "Home" });
    expect(document.activeElement).toBe(columns[0]);
  });

  it("says so when nothing was invoiced", () => {
    render(<DailyChart days={days.map((d) => ({ ...d, invoiced: 0 }))} currency="INR" />);
    expect(screen.getByText("No invoices in this period.")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Invoiced each day" })).toBeNull();
  });
});
