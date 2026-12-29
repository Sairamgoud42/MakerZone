import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { CommissionReport } from "@/modules/salon";

import { CommissionView } from "./commission-view";

const totals = { items: 1, base: 500, earned: 200, reversed: 100, amount: 100 };
const report: CommissionReport = {
  from: "2026-12-01",
  to: "2026-12-31",
  rows: [
    { staffId: "st-1", name: "Bina", isActive: true, ...totals },
    { staffId: "st-2", name: "Asha", isActive: false, ...totals, amount: 0 },
  ],
  totals,
  lines: [
    {
      id: "e-1",
      date: "2026-12-07",
      entry: "reversed",
      staffId: "st-1",
      name: "Bina",
      invoiceId: "i-1",
      invoiceNumber: "INV/1",
      description: "Cut",
      qty: 2,
      base: -500,
      rateType: "percent",
      rate: 20,
      amount: -100,
    },
  ],
};
const show = (props: Partial<Parameters<typeof CommissionView>[0]> = {}) =>
  render(
    <CommissionView
      report={report}
      currency="INR"
      staffHref={(id) => `/commissions?staff=${id}`}
      linkInvoices
      {...props}
    />,
  );

describe("CommissionView", () => {
  it("shows each person, linked to what it is for", () => {
    show();
    const table = within(screen.getByRole("table", { name: "Staff" }));
    expect(table.getByRole("link", { name: "Bina" }).getAttribute("href")).toBe(
      "/commissions?staff=st-1",
    );
    expect(table.getByText("Asha (inactive)")).toBeTruthy();
    expect(table.getByText("Total")).toBeTruthy();
  });

  it("marks what was taken back and links the bill", () => {
    show();
    const row = within(screen.getByRole("table", { name: "What it is for" })).getAllByRole(
      "row",
    )[1];
    expect(row.textContent).toContain("2 × Cut");
    expect(row.textContent).toContain("taken back");
    expect(row.textContent).toContain("20%");
    expect(within(row).getByRole("link", { name: "INV/1" }).getAttribute("href")).toBe(
      "/invoices/i-1",
    );
  });

  it("names bills without a link for those who can't open them", () => {
    show({ linkInvoices: false });
    expect(screen.queryByRole("link", { name: "INV/1" })).toBeNull();
    expect(screen.getByText("INV/1")).toBeTruthy();
  });

  it("says so when there is nothing", () => {
    show({ report: { ...report, rows: [], lines: [] } });
    expect(screen.getByText("No commission in this period.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
