import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { CustomerMembership } from "@/modules/salon";

import { CustomerMemberships } from "./customer-memberships";

const gold: CustomerMembership = {
  id: "h-1",
  name: "Gold",
  kind: "value",
  status: "active",
  startsOn: "2026-12-01",
  expiresOn: "2027-12-01",
  credit: 6000,
  balance: 5500,
  invoice: { id: "i-1", invoiceNumber: "INV/1" },
  services: [],
  uses: [
    {
      id: "u-2",
      at: "2026-12-05T10:00:00Z",
      entry: "restored",
      service: null,
      sessions: null,
      amount: 300,
      invoice: null,
    },
    {
      id: "u-1",
      at: "2026-12-04T10:00:00Z",
      entry: "redeemed",
      service: null,
      sessions: null,
      amount: 800,
      invoice: { id: "i-2", invoiceNumber: "INV/2" },
    },
  ],
};
const show = (memberships: CustomerMembership[]) =>
  render(<CustomerMemberships memberships={memberships} currency="INR" timeZone="Asia/Kolkata" />);

describe("CustomerMemberships", () => {
  it("shows what is left, until when, and every use", () => {
    show([gold]);
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getByText("₹5,500 of ₹6,000 left")).toBeTruthy();
    expect(screen.getByText(/until 1 Dec 2027/)).toBeTruthy();
    expect(screen.getByText("₹800 used")).toBeTruthy();
    expect(screen.getByText("₹300 given back")).toBeTruthy();
    expect(screen.getByRole("link", { name: "INV/2" }).getAttribute("href")).toBe("/invoices/i-2");
  });

  it("explains one that isn't paid for yet, and none at all", () => {
    show([{ ...gold, status: "unpaid", uses: [] }]);
    expect(screen.getByText("It can be used once its invoice is paid in full.")).toBeTruthy();
    show([]);
    expect(screen.getByText(/None yet/)).toBeTruthy();
  });
});
