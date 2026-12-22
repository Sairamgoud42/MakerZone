import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { HistoryEntry, HistoryMoment } from "@/modules/subscriptions";

import { HistoryList, actorText, describeEntry } from "./history-list";

const blank: HistoryEntry = {
  type: "",
  fromStatus: null,
  toStatus: null,
  plan: null,
  previousPlan: null,
  billingCycle: null,
  amount: null,
  currency: null,
  method: null,
  renewal: false,
  until: null,
  module: null,
  status: null,
  document: null,
};
const entry = (changes: Partial<HistoryEntry>): HistoryEntry => ({ ...blank, ...changes });
/** Dates as YYYY-MM-DD, whatever the time zone of the machine running the tests. */
const day = (iso: string) => iso.slice(0, 10);

describe("describeEntry", () => {
  it.each<[Partial<HistoryEntry>, string]>([
    [
      { type: "created", toStatus: "trialing", plan: "Starter" },
      "Subscription started on the Starter plan, with a free trial.",
    ],
    [
      { type: "created", toStatus: "active", plan: "Growth", billingCycle: "yearly" },
      "Subscription started on the Growth plan (yearly).",
    ],
    [
      { type: "status_changed", fromStatus: "past_due", toStatus: "grace", plan: "Growth" },
      "Status: Payment due → grace period.",
    ],
    [
      {
        type: "status_changed",
        fromStatus: "trialing",
        toStatus: "active",
        plan: "Growth",
        previousPlan: "Starter",
      },
      "Status: Free trial → active. Plan: Starter → Growth.",
    ],
    [{ type: "plan_changed", plan: "Pro", previousPlan: "Growth" }, "Plan: Growth → Pro."],
    [{ type: "cancel_scheduled" }, "Cancelled: the plan ends when the period paid for ends."],
    [{ type: "cancel_undone" }, "Cancellation undone: the plan continues."],
    [
      {
        type: "plan_assigned",
        plan: "Growth",
        billingCycle: "monthly",
        until: "2027-01-22T00:00:00Z",
      },
      "Plan set to the Growth plan (monthly), paid until 2027-01-22.",
    ],
    [
      { type: "trial_extended", until: "2027-01-05T00:00:00Z" },
      "Free trial extended to 2027-01-05.",
    ],
    [{ type: "comped", until: "2027-02-01T00:00:00Z" }, "Free days added: paid until 2027-02-01."],
    [{ type: "addon_added", module: "Inventory" }, "Add-on added: Inventory."],
    [{ type: "addon_removed", module: "Inventory" }, "Add-on removed: Inventory."],
    [
      {
        type: "payment_received",
        amount: 1178.82,
        currency: "INR",
        method: "upi",
        until: "2027-01-21T09:00:00Z",
      },
      "Payment of ₹1,178.82 received (UPI), paid until 2027-01-21.",
    ],
    [
      { type: "payment_received", amount: 588, currency: "INR", renewal: true },
      "Renewal payment of ₹588 received.",
    ],
    [
      { type: "refund", amount: 100, currency: "INR", status: "processed" },
      "Refund of ₹100 for the unused days of the plan you upgraded from. Sent: it reaches your account in 5 to 7 working days.",
    ],
    [
      {
        type: "change_scheduled",
        plan: "Starter",
        billingCycle: "yearly",
        amount: 5888.2,
        currency: "INR",
        until: "2027-02-01T00:00:00Z",
        status: "pending",
      },
      "Change to the Starter plan (yearly) scheduled for 2027-02-01: ₹5,888.20 a year with GST.",
    ],
    [
      {
        type: "change_scheduled",
        plan: "Starter",
        billingCycle: "monthly",
        amount: 588.82,
        currency: "INR",
        until: "2027-02-01T00:00:00Z",
        status: "cancelled",
      },
      "Change to the Starter plan (monthly) scheduled for 2027-02-01: ₹588.82 a month with GST. It was cancelled.",
    ],
    [{ type: "something_new" }, "Something new."],
  ])("%o", (changes, text) => {
    expect(describeEntry(entry(changes), day)).toBe(text);
  });
});

describe("actorText", () => {
  it("names who made the change", () => {
    expect(actorText({ kind: "member", name: "Asha Rao", isYou: false })).toBe("By Asha Rao");
    expect(actorText({ kind: "member", name: null, isYou: false })).toBe("By a team member");
    expect(actorText({ kind: "member", name: "Asha Rao", isYou: true })).toBe("By you");
    expect(actorText({ kind: "makerzone" })).toBe("By MakerZone");
    expect(actorText({ kind: "automatic" })).toBe("Automatic");
  });
});

describe("HistoryList", () => {
  const moments: HistoryMoment[] = [
    {
      at: "2026-12-21T09:00:00.654321+00:00",
      actor: { kind: "automatic" },
      entries: [
        entry({
          type: "payment_received",
          amount: 1178.82,
          currency: "INR",
          document: { id: "inv-1", number: "MZ/26-27/00012" },
        }),
        entry({ type: "refund", amount: 100, currency: "INR", status: "pending" }),
        entry({
          type: "refund",
          amount: 50,
          currency: "INR",
          status: "processed",
          document: { id: "cn-1", number: "MZCN/26-27/0001" },
        }),
      ],
    },
    {
      at: "2026-12-20T03:30:00+00:00",
      actor: { kind: "member", name: null, isYou: true },
      entries: [entry({ type: "payment_received", amount: 588, currency: "INR" })],
    },
  ];

  it("shows each moment with when, who and what, in the business's time zone", () => {
    render(<HistoryList moments={moments} timezone="Asia/Kolkata" />);
    const rows = screen.getAllByRole("listitem").filter((li) => li.querySelector("time"));
    expect(rows).toHaveLength(2);

    const first = within(rows[0]!);
    // 09:00 UTC is 2:30 pm in India.
    expect(first.getByText(/21 Dec 2026, 2:30\s?pm/i)).toBeTruthy();
    expect(first.getByText("Automatic")).toBeTruthy();
    expect(
      first.getByRole("link", { name: "Invoice MZ/26-27/00012 (PDF)" }).getAttribute("href"),
    ).toBe("/api/v1/subscription/invoices/inv-1/pdf");
    expect(
      first.getByRole("link", { name: "Credit note MZCN/26-27/0001 (PDF)" }).getAttribute("href"),
    ).toBe("/api/v1/subscription/invoices/cn-1/pdf");
    expect(first.getAllByRole("link")).toHaveLength(2);

    const second = within(rows[1]!);
    expect(second.getByText("By you")).toBeTruthy();
    expect(second.getByText(/Invoice being prepared/)).toBeTruthy();
  });

  it("falls back to India time for a time zone it doesn't know", () => {
    render(<HistoryList moments={moments.slice(1)} timezone="Not/AZone" />);
    expect(screen.getByText(/20 Dec 2026, 9:00\s?am/i)).toBeTruthy();
  });

  it("says when nothing has changed yet", () => {
    render(<HistoryList moments={[]} timezone="Asia/Kolkata" />);
    expect(screen.getByText("No changes yet.")).toBeTruthy();
  });
});
