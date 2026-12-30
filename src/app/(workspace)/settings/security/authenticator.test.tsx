/**
 * Two-step sign-in controls (Task 11.9) in a browser-like DOM; the server
 * actions are mocked.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  confirmAuthenticatorAction,
  removeAuthenticatorAction,
  startAuthenticatorSetupAction,
} from "./actions";
import { Authenticator } from "./authenticator";

vi.mock("./actions", () => ({
  startAuthenticatorSetupAction: vi.fn(),
  confirmAuthenticatorAction: vi.fn(),
  removeAuthenticatorAction: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const FACTOR = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a09";

beforeEach(() => {
  vi.mocked(startAuthenticatorSetupAction).mockReset();
  vi.mocked(confirmAuthenticatorAction).mockReset();
  vi.mocked(removeAuthenticatorAction).mockReset();
  vi.mocked(toast.success).mockReset();
});

describe("Authenticator", () => {
  it("sets up an authenticator: QR code and key, then a code", async () => {
    render(<Authenticator factorId={null} />);
    expect(screen.getByText(/Off\./)).toBeTruthy();
    vi.mocked(startAuthenticatorSetupAction).mockResolvedValueOnce({
      ok: true,
      data: {
        factorId: FACTOR,
        qrCode: "data:image/svg+xml;base64,AA==",
        secret: "JBSWY3DPEHPK3PXP",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Set up an authenticator app" }));
    expect(await screen.findByAltText("QR code for your authenticator app")).toBeTruthy();
    expect(screen.getByText("JBSWY3DPEHPK3PXP")).toBeTruthy();
    // The form resets to the new factor in an effect: let it finish, or it
    // can clear the code typed next.
    await act(async () => {});

    vi.mocked(confirmAuthenticatorAction).mockResolvedValueOnce({
      ok: false,
      error: {
        code: "VALIDATION_FAILED",
        message: "That code didn't work.",
        requestId: "req-1",
        issues: [{ path: "code", message: "That code didn't work." }],
      },
    });
    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: "123456" } });
    fireEvent.click(await screen.findByRole("button", { name: "Turn on" }));
    expect(await screen.findByText("That code didn't work.")).toBeTruthy();
    expect(confirmAuthenticatorAction).toHaveBeenCalledWith({ factorId: FACTOR, code: "123456" });

    vi.mocked(confirmAuthenticatorAction).mockResolvedValueOnce({ ok: true, data: undefined });
    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: "654321" } });
    fireEvent.click(await screen.findByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Two-step sign-in is on."));
  });

  it("explains why setup couldn't start", async () => {
    render(<Authenticator factorId={null} />);
    vi.mocked(startAuthenticatorSetupAction).mockResolvedValueOnce({
      ok: false,
      error: { code: "INTERNAL", message: "Could not start authenticator setup.", requestId: "r" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Set up an authenticator app" }));
    expect(await screen.findByText("Could not start authenticator setup.")).toBeTruthy();
  });

  it("turns it off after asking", async () => {
    render(<Authenticator factorId={FACTOR} />);
    expect(screen.getByText(/On\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Turn off two-step sign-in" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Turn off two-step sign-in?" });
    expect(dialog.textContent).toContain("Your password alone will be enough to sign in.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(removeAuthenticatorAction).not.toHaveBeenCalled();

    vi.mocked(removeAuthenticatorAction).mockResolvedValueOnce({ ok: true, data: undefined });
    fireEvent.click(screen.getByRole("button", { name: "Turn off two-step sign-in" }));
    fireEvent.click(await screen.findByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Two-step sign-in is off."));
    expect(removeAuthenticatorAction).toHaveBeenCalledWith(FACTOR);
  });
});
