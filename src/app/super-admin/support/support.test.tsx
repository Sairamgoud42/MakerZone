/**
 * Answering support tickets from the admin portal (Task 12.1) in a
 * browser-like DOM; the server actions are mocked.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AdminReplyForm, TicketControls } from "./[id]/ticket-admin-forms";
import { adminReplyTicketAction, adminUpdateTicketAction } from "./actions";

vi.mock("./actions", () => ({ adminReplyTicketAction: vi.fn(), adminUpdateTicketAction: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const K = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";
const ME = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a03";
const PRIYA = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a04";
const AGENTS = [
  { userId: ME, name: "Asha", role: "super_admin" as const },
  { userId: PRIYA, name: "Priya", role: "support_admin" as const },
];

beforeEach(() => {
  vi.mocked(adminReplyTicketAction).mockReset().mockResolvedValue({ ok: true, data: undefined });
  vi.mocked(adminUpdateTicketAction).mockReset().mockResolvedValue({ ok: true, data: undefined });
  vi.mocked(toast.success).mockReset();
});

describe("AdminReplyForm", () => {
  it("replies, and says where the ticket goes next", async () => {
    render(<AdminReplyForm ticketId={K} />);
    fireEvent.change(screen.getByLabelText("Reply"), { target: { value: "Fixed it." } });
    fireEvent.change(screen.getByLabelText("Then"), { target: { value: "resolved" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));

    await waitFor(() =>
      expect(adminReplyTicketAction).toHaveBeenCalledWith(K, {
        body: "Fixed it.",
        internal: false,
        status: "resolved",
      }),
    );
    expect(toast.success).toHaveBeenCalledWith("Reply sent. The business is told.");
  });

  it("adds an internal note without changing where it is", async () => {
    render(<AdminReplyForm ticketId={K} />);
    fireEvent.click(screen.getByLabelText(/^Internal note: the business/));
    expect(screen.queryByLabelText("Then")).toBeNull();
    fireEvent.change(screen.getByLabelText("Internal note"), { target: { value: "Ask billing" } });
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));

    await waitFor(() =>
      expect(adminReplyTicketAction).toHaveBeenCalledWith(K, {
        body: "Ask billing",
        internal: true,
      }),
    );
    expect(toast.success).toHaveBeenCalledWith("Note added.");
  });
});

describe("TicketControls", () => {
  const controls = () =>
    render(
      <TicketControls
        ticketId={K}
        status="pending_internal"
        priority="normal"
        assignedTo={PRIYA}
        agents={AGENTS}
        me={ME}
      />,
    );

  it("sends only what changed", async () => {
    controls();
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Priority"), { target: { value: "urgent" } });
    fireEvent.change(screen.getByLabelText("Assigned to"), { target: { value: "" } });
    fireEvent.click(save);

    await waitFor(() =>
      expect(adminUpdateTicketAction).toHaveBeenCalledWith(K, {
        priority: "urgent",
        assignedTo: null,
      }),
    );
  });

  it("assigns it to the caller in one click, and says resolving tells the business", async () => {
    controls();
    expect(screen.getByRole("option", { name: "Asha (you)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Assign to me" }));
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "resolved" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(adminUpdateTicketAction).toHaveBeenCalledWith(K, {
        status: "resolved",
        assignedTo: ME,
      }),
    );
    expect(toast.success).toHaveBeenCalledWith("Resolved. The business is told.");
  });

  it("shows what was refused next to the field", async () => {
    vi.mocked(adminUpdateTicketAction).mockResolvedValueOnce({
      ok: false,
      error: {
        code: "VALIDATION_FAILED",
        message: "Choose a platform admin.",
        issues: [{ path: "assignedTo", message: "Choose a platform admin." }],
        requestId: "r-1",
      },
    });
    controls();
    fireEvent.click(screen.getByRole("button", { name: "Assign to me" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Choose a platform admin.")).toBeTruthy();
  });
});
