import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PaymentAccount } from "@/modules/core";

import { PaymentAccountForm } from "./payment-account-form";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ACCOUNT: PaymentAccount = {
  provider: "razorpay",
  keyId: "rzp_live_glow01",
  mode: "live",
  connectedAt: "2027-01-04T03:00:00Z",
};

const onConnect = vi.fn();
const onDisconnect = vi.fn();

beforeEach(() => {
  onConnect.mockReset().mockResolvedValue({ ok: true, data: undefined });
  onDisconnect.mockReset().mockResolvedValue({ ok: true, data: undefined });
  vi.mocked(toast.success).mockReset();
});

const show = (account: PaymentAccount | null, canManage = true) =>
  render(
    <PaymentAccountForm
      account={account}
      canManage={canManage}
      onConnect={onConnect}
      onDisconnect={onDisconnect}
    />,
  );

describe("PaymentAccountForm", () => {
  it("connects the keys typed", async () => {
    show(null);
    expect(screen.getByText("No Razorpay account is connected.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Key id"), { target: { value: "rzp_test_glow01" } });
    fireEvent.change(screen.getByLabelText("Key secret"), { target: { value: "secret-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() =>
      expect(onConnect).toHaveBeenCalledWith({ keyId: "rzp_test_glow01", keySecret: "secret-1" }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Razorpay account connected."));
  });

  it("shows Razorpay's refusal on the secret", async () => {
    onConnect.mockResolvedValue({
      ok: false,
      error: {
        code: "VALIDATION_FAILED",
        message: "Razorpay didn't accept these keys.",
        issues: [{ path: "keySecret", message: "Razorpay didn't accept these keys. Check them." }],
      },
    });
    show(null);
    fireEvent.change(screen.getByLabelText("Key id"), { target: { value: "rzp_test_glow01" } });
    fireEvent.change(screen.getByLabelText("Key secret"), { target: { value: "wrong-secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByText("Razorpay didn't accept these keys. Check them.")).toBeTruthy();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("shows the account, and why it can't be disconnected", async () => {
    onDisconnect.mockResolvedValue({
      ok: false,
      error: {
        code: "CONFLICT",
        message: "The booking rules ask for deposits: turn them off first.",
      },
    });
    show(ACCOUNT);
    expect(screen.getByText("rzp_live_glow01")).toBeTruthy();
    expect(screen.getByText("Live: customers pay real money")).toBeTruthy();
    expect(screen.queryByLabelText("Key secret")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The booking rules ask for deposits: turn them off first.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Replace keys" }));
    expect(screen.getByLabelText("Key secret")).toBeTruthy();
  });

  it("is read-only without settings.manage", () => {
    show(ACCOUNT, false);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
