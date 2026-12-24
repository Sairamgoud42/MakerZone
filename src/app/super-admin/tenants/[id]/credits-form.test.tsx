/**
 * A business's messaging credits on the Super Admin page (Task 10.5) in a
 * browser-like DOM. The Server Action is a stand-in; the form is real.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CreditsPanel } from "./credits-panel";
import { GrantCreditsDialog } from "./credits-form";
import { grantMessagingCreditsAction } from "./usage-actions";

vi.mock("./usage-actions", () => ({ grantMessagingCreditsAction: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const TENANT = "00000000-0000-0000-0000-000000000001";

const open = () => {
  render(<GrantCreditsDialog tenantId={TENANT} />);
  fireEvent.click(screen.getByRole("button", { name: "Add or remove credits" }));
};
const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

beforeEach(() => {
  vi.mocked(grantMessagingCreditsAction).mockReset();
  vi.mocked(toast.success).mockReset();
});

describe("GrantCreditsDialog", () => {
  it("adds WhatsApp credits, with a reason", async () => {
    vi.mocked(grantMessagingCreditsAction).mockResolvedValue({ ok: true, data: undefined });
    open();
    fireEvent.change(screen.getByLabelText("Channel"), { target: { value: "whatsapp" } });
    fireEvent.change(screen.getByLabelText("Credits"), { target: { value: "500" } });
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Reason (kept in the audit log)"), {
      target: { value: "Paid by bank transfer" },
    });
    fireEvent.click(save());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("WhatsApp credits saved"));
    expect(grantMessagingCreditsAction).toHaveBeenCalledWith(TENANT, {
      channel: "whatsapp",
      amount: "500",
      reason: "Paid by bank transfer",
    });
  });

  it("shows why it was refused", async () => {
    vi.mocked(grantMessagingCreditsAction).mockResolvedValue({
      ok: false,
      error: {
        code: "VALIDATION_FAILED",
        message: "That would take the SMS credits below 0.",
        requestId: "r-1",
      },
    });
    open();
    fireEvent.change(screen.getByLabelText("Credits"), { target: { value: "-50" } });
    fireEvent.change(screen.getByLabelText("Reason (kept in the audit log)"), {
      target: { value: "Correction" },
    });
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toBe(
      "That would take the SMS credits below 0.",
    );
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("CreditsPanel", () => {
  const data = {
    balances: [
      { channel: "sms" as const, balance: 120000, usedThisMonth: 30, updatedAt: null },
      { channel: "whatsapp" as const, balance: 0, usedThisMonth: 0, updatedAt: null },
    ],
    grants: [
      {
        id: "g-1",
        channel: "sms" as const,
        amount: -50,
        balanceAfter: 120000,
        reason: "Correction",
        by: "p@example.com",
        createdAt: "2026-12-20T10:00:00Z",
      },
    ],
  };

  it("shows what is left, what was used this month and the grants", () => {
    render(<CreditsPanel tenantId={TENANT} data={data} canChange={false} />);
    expect(screen.getByText("1,20,000 left · 30 used this month")).toBeTruthy();
    expect(screen.getByText("0 left · 0 used this month")).toBeTruthy();
    const grant = screen.getByRole("list", { name: "Credits added and taken away" });
    expect(grant.textContent).toContain("−50 SMS");
    expect(grant.textContent).toContain("p@example.com · “Correction”");
    expect(screen.queryByRole("button", { name: "Add or remove credits" })).toBeNull();
  });

  it("lets a Super Admin change them", () => {
    render(<CreditsPanel tenantId={TENANT} data={{ ...data, grants: [] }} canChange />);
    expect(screen.getByText("No credits added yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add or remove credits" })).toBeTruthy();
  });
});
