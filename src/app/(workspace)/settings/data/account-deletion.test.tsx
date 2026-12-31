/** The account deletion settings (Task 12.7) in a browser-like DOM; the Server Actions are mocked. */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountDeletion, AccountDeletionState } from "@/modules/privacy";

import { AccountDeletionPanel } from "./account-deletion";
import { cancelAccountDeletionAction, requestAccountDeletionAction } from "./actions";

vi.mock("./actions", () => ({
  cancelAccountDeletionAction: vi.fn(),
  requestAccountDeletionAction: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ID = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";

const deletion = (overrides: Partial<AccountDeletion> = {}): AccountDeletion => ({
  id: ID,
  status: "scheduled",
  requestedAt: "2027-01-18T09:00:00Z",
  requestedBy: "Asha",
  scheduledFor: "2027-02-17T09:00:00Z",
  reason: null,
  cancelledAt: null,
  cancelledBy: null,
  startedAt: null,
  completedAt: null,
  ...overrides,
});

const state = (d: AccountDeletion | null = null): AccountDeletionState => ({
  confirmWith: "glow-salon",
  graceDays: 30,
  deletion: d,
});

const deleteButton = () =>
  screen.getByRole("button", { name: "Delete this business" }) as HTMLButtonElement;

beforeEach(() => {
  vi.mocked(requestAccountDeletionAction).mockReset();
  vi.mocked(cancelAccountDeletionAction).mockReset();
  vi.mocked(toast.success).mockReset();
});

describe("account deletion", () => {
  it("asks for the web address name before it can be deleted", () => {
    render(<AccountDeletionPanel state={state()} timeZone="Asia/Kolkata" />);
    expect(screen.getByText(/After 30 days we delete the business/)).toBeTruthy();
    expect(deleteButton().disabled).toBe(true);

    const confirm = screen.getByLabelText("Type glow-salon to confirm");
    fireEvent.change(confirm, { target: { value: "glow" } });
    expect(deleteButton().disabled).toBe(true);
    fireEvent.change(confirm, { target: { value: " Glow-Salon " } });
    expect(deleteButton().disabled).toBe(false);
  });

  it("asks for the deletion, with the reason", async () => {
    vi.mocked(requestAccountDeletionAction).mockResolvedValue({
      ok: true,
      data: { scheduledFor: "2027-02-17T09:00:00Z" },
    });
    render(<AccountDeletionPanel state={state()} timeZone="Asia/Kolkata" />);
    fireEvent.change(screen.getByLabelText("Type glow-salon to confirm"), {
      target: { value: "glow-salon" },
    });
    fireEvent.change(screen.getByLabelText("Why are you leaving? (optional)"), {
      target: { value: "Closing the shop" },
    });
    fireEvent.click(deleteButton());

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "The business will be deleted in 30 days. We've told its owners.",
      ),
    );
    expect(requestAccountDeletionAction).toHaveBeenCalledWith({
      confirm: "glow-salon",
      reason: "Closing the shop",
    });
  });

  it("shows why it couldn't", async () => {
    vi.mocked(requestAccountDeletionAction).mockResolvedValue({
      ok: false,
      error: {
        code: "CONFLICT",
        message: "This business is already set to be deleted.",
        requestId: "r-1",
      },
    });
    render(<AccountDeletionPanel state={state()} timeZone="Asia/Kolkata" />);
    fireEvent.change(screen.getByLabelText("Type glow-salon to confirm"), {
      target: { value: "glow-salon" },
    });
    fireEvent.click(deleteButton());
    expect((await screen.findByRole("alert")).textContent).toBe(
      "This business is already set to be deleted.",
    );
  });

  it("says when a scheduled one happens, and any owner can cancel it", async () => {
    vi.mocked(cancelAccountDeletionAction).mockResolvedValue({ ok: true, data: null });
    render(<AccountDeletionPanel state={state(deletion())} timeZone="Asia/Kolkata" />);

    expect(screen.getByRole("status").textContent).toContain(
      "This business will be deleted on 17 February 2027. Asha asked for it on 18 January 2027.",
    );
    expect(screen.queryByRole("button", { name: "Delete this business" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Cancel the deletion" }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep the business" }));
    await waitFor(() => expect(cancelAccountDeletionAction).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "The deletion is cancelled. If your plan stopped renewing, choose it again.",
      ),
    );
  });

  it("says when the last one was cancelled", () => {
    render(
      <AccountDeletionPanel
        state={state(
          deletion({
            status: "cancelled",
            cancelledAt: "2027-01-20T09:00:00Z",
            cancelledBy: "Chitra",
          }),
        )}
        timeZone="Asia/Kolkata"
      />,
    );
    expect(
      screen.getByText("The last deletion was cancelled on 20 January 2027 by Chitra."),
    ).toBeTruthy();
    expect(deleteButton()).toBeTruthy();
  });

  it("can't stop one that has started", () => {
    render(
      <AccountDeletionPanel
        state={state(deletion({ status: "deleting", startedAt: "2027-02-17T10:00:00Z" }))}
        timeZone="Asia/Kolkata"
      />,
    );
    expect(screen.getByRole("status").textContent).toBe(
      "The deletion has started and can't be stopped.",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});
