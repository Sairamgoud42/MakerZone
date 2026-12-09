/**
 * The reports' pieces (Task 8.3) in a browser-like DOM: how they write days,
 * hours and shares, the table, and what each report shows.
 */
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { formatMoney } from "@/modules/core";
import type {
  CustomersReport,
  SalesReport,
  ServicesReport,
  StaffReport,
} from "@/modules/reporting";

import { dayLabel, hoursLabel, monthLabel, periodLabel, shareLabel } from "./format";
import { ReportTable } from "./report-table";
import { CustomersView, SalesView, ServicesView, StaffView } from "./report-views";

const rowsOf = (table: HTMLElement) =>
  within(table)
    .getAllByRole("row")
    .map((row) =>
      Array.from(row.querySelectorAll("th, td")).map((cell) => cell.textContent?.trim()),
    );

describe("format", () => {
  it("writes days and months", () => {
    expect(dayLabel("2026-12-07")).toBe("Mon, 7 Dec");
    expect(dayLabel("2026-12-07", true)).toBe("Mon, 7 Dec 2026");
    expect(monthLabel("2026-12-01")).toBe("Dec 2026");
    expect(periodLabel("2026-12-01", "month")).toBe("Dec 2026");
    expect(periodLabel("2026-12-01", "day")).toBe("Tue, 1 Dec");
  });

  it("writes hours and shares", () => {
    expect(hoursLabel(0)).toBe("0m");
    expect(hoursLabel(45)).toBe("45m");
    expect(hoursLabel(180)).toBe("3h");
    expect(hoursLabel(750)).toBe("12h 30m");
    expect(shareLabel(0.1875)).toBe("19%");
    expect(shareLabel(null)).toBe("–");
  });
});

describe("ReportTable", () => {
  it("says so when there is nothing", () => {
    render(
      <ReportTable id="t" title="Things" columns={[{ label: "A" }]} rows={[]} empty="None." />,
    );
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("None.")).toBeTruthy();
  });

  it("names each row in its first cell and ends with the total", () => {
    render(
      <ReportTable
        id="t"
        title="Things"
        columns={[{ label: "Name" }, { label: "Count", numeric: true }]}
        rows={[
          { key: "a", cells: ["A", "1"] },
          { key: "b", cells: ["B", "2"] },
        ]}
        total={["Total", "3"]}
        empty="None."
      />,
    );
    const table = screen.getByRole("table", { name: "Things" });
    expect(rowsOf(table)).toEqual([
      ["Name", "Count"],
      ["A", "1"],
      ["B", "2"],
      ["Total", "3"],
    ]);
    expect(within(table).getByRole("rowheader", { name: "A" })).toBeTruthy();
    expect(within(table).getByRole("columnheader", { name: "Count" }).className).toContain(
      "text-right",
    );
  });
});

const sales: SalesReport = {
  from: "2026-12-01",
  to: "2026-12-02",
  interval: "day",
  periods: [
    { period: "2026-12-01", invoices: 2, invoiced: 1770, discount: 100, tax: 270, collected: 1000 },
    { period: "2026-12-02", invoices: 0, invoiced: 0, discount: 0, tax: 0, collected: 770 },
  ],
  methods: [{ method: "upi", payments: 2, amount: 1770 }],
  branches: [
    { branchId: "b-1", name: "Main", invoices: 2, invoiced: 1770, collected: 1770, due: 0 },
  ],
  totals: {
    invoices: 2,
    invoiced: 1770,
    discount: 100,
    tax: 270,
    collected: 1770,
    due: 0,
    cancelled: 1,
    cancelledAmount: 500,
  },
};

describe("SalesView", () => {
  it("gives the totals, each day and the payment methods", () => {
    render(<SalesView report={sales} currency="INR" />);
    const byDay = screen.getByRole("table", { name: "By day" });
    expect(rowsOf(byDay)[1]).toEqual([
      "Tue, 1 Dec",
      "2",
      formatMoney(1770, "INR"),
      formatMoney(100, "INR"),
      formatMoney(270, "INR"),
      formatMoney(1000, "INR"),
    ]);
    expect(rowsOf(byDay).at(-1)?.[0]).toBe("Total");
    expect(rowsOf(screen.getByRole("table", { name: "Payment methods" }))[1]).toEqual([
      "UPI",
      "2",
      formatMoney(1770, "INR"),
    ]);
    expect(screen.getByText(/1 invoice from this period cancelled since/)).toBeTruthy();
    // One branch: no branch table.
    expect(screen.queryByRole("table", { name: "Branches" })).toBeNull();
  });

  it("goes month by month without the daily chart", () => {
    render(
      <SalesView
        report={{
          ...sales,
          interval: "month",
          periods: [{ ...sales.periods[0], period: "2026-12-01" }],
          branches: [...sales.branches, { ...sales.branches[0], branchId: "b-2", name: "Annex" }],
        }}
        currency="INR"
      />,
    );
    expect(rowsOf(screen.getByRole("table", { name: "By month" }))[1][0]).toBe("Dec 2026");
    expect(screen.queryByRole("group", { name: "Invoiced each day" })).toBeNull();
    expect(screen.getByRole("table", { name: "Branches" })).toBeTruthy();
  });
});

describe("StaffView", () => {
  it("shows hours and how busy, marking who has left", () => {
    const report: StaffReport = {
      from: "2026-12-01",
      to: "2026-12-02",
      rows: [
        {
          staffId: "s-1",
          name: "Asha",
          isActive: true,
          appointments: 2,
          services: 1,
          noShows: 1,
          billed: 1180,
          bookedMinutes: 90,
          workingMinutes: 480,
        },
        {
          staffId: "s-2",
          name: "Ravi",
          isActive: false,
          appointments: 0,
          services: 0,
          noShows: 0,
          billed: 0,
          bookedMinutes: 0,
          workingMinutes: 0,
        },
      ],
    };
    render(<StaffView report={report} currency="INR" />);
    expect(rowsOf(screen.getByRole("table", { name: "Staff" })).slice(1)).toEqual([
      ["Asha", "2", "1", "1", formatMoney(1180, "INR"), "1h 30m", "8h", "19%"],
      ["Ravi (inactive)", "0", "0", "0", formatMoney(0, "INR"), "0m", "0m", "–"],
    ]);
  });
});

describe("ServicesView", () => {
  it("names items typed on invoices", () => {
    const report: ServicesReport = {
      from: "2026-12-01",
      to: "2026-12-02",
      rows: [{ serviceId: null, name: null, booked: 0, done: 0, sold: 2.5, billed: 250 }],
    };
    render(<ServicesView report={report} currency="INR" />);
    expect(rowsOf(screen.getByRole("table", { name: "Services" }))[1]).toEqual([
      "Other items",
      "0",
      "0",
      "2.5",
      formatMoney(250, "INR"),
    ]);
  });
});

describe("CustomersView", () => {
  it("links each top customer to their page", () => {
    const report: CustomersReport = {
      from: "2026-12-01",
      to: "2026-12-02",
      summary: { added: 1, visiting: 2, new: 1, returning: 1 },
      top: [
        {
          customerId: "c-1",
          name: "Meera",
          phone: "+919876543210",
          visits: 1,
          invoices: 1,
          spent: 1180,
          lastAt: "2026-12-01",
        },
      ],
    };
    render(<CustomersView report={report} currency="INR" />);
    expect(screen.getByRole("link", { name: "Meera" }).getAttribute("href")).toBe("/customers/c-1");
    expect(rowsOf(screen.getByRole("table", { name: "Top customers" }))[1]).toEqual([
      "Meera",
      "+91 98765 43210",
      "1",
      "1",
      formatMoney(1180, "INR"),
      "Tue, 1 Dec",
    ]);
  });
});
