/**
 * A business's account deletion on the Super Admin page (Task 12.7) in a
 * browser-like DOM. The Server Action is a stand-in.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AdminAccountDeletion } from "@/modules/privacy";

import { cancelDeletionAction } from "./deletion-actions";
import { DeletionPanel } from "./deletion-panel";

vi.mock("./deletion-actions", () => ({ cancelDeletionAction: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const TENANT = "00000000-0000-0000-0000-000000000001";
const REQUEST = "00000000-0000-0000-0000-0000000000d1";

const data = (
  overrides: Partial<NonNullable<AdminAccountDeletion["deletion"]>> = {},
): AdminAccountDeletion => ({
  deletion: {
    id: REQUEST,
    status: "scheduled",
    requestedAt: "2027-01-18T09:00:00Z",
    requestedBy: "Asha",
    scheduledFor: "2027-02-17T09:00:00Z",
    reason: "Closing the shop",
    cancelledAt: null,
    cancelledBy: null,
    startedAt: null,
    completedAt: null,
    stage: null,
    attempts: 0,
    lastError: null,
    retainUntil: null,
    summary: { deleted: {}, kept: {}, files: {} },
    ...overrides,
  },
  history: [
    {
      id: "h1",
      requestId: REQUEST,
      event: "requested",
      entity: null,
      rows: null,
      details: { reason: "Closing the shop" },
      actorType: "user",
      actor: "Asha",
      performedAt: "2027-01-18T09:00:00Z",
    },
  ],
});

beforeEach(() => {
  vi.mocked(cancelDeletionAction).mockReset();
  vi.mocked(toast.success).mockReset();
});

describe("DeletionPanel", () => {
  it("says when nobody asked", () => {
    render(<DeletionPanel tenantId={TENANT} data={{ deletion: null, history: [] }} canChange />);
    expect(screen.getByText("Its owners haven't asked to delete it.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows a scheduled one and its audit, and a Super Admin cancels it with a reason", async () => {
    vi.mocked(cancelDeletionAction).mockResolvedValue({ ok: true, data: undefined });
    render(<DeletionPanel tenantId={TENANT} data={data()} canChange />);
    expect(screen.getByText("Scheduled")).toBeTruthy();
    expect(screen.getByText("Closing the shop")).toBeTruthy();
    expect(screen.getByText("Deletion audit (1 step)")).toBeTruthy();
    expect(screen.getByText(/“Closing the shop”/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel the deletion" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", {
      name: "Cancel the deletion",
    }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Reason (kept in the deletion audit)"), {
      target: { value: "The owner called" },
    });
    fireEvent.click(confirm);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Deletion cancelled"));
    expect(cancelDeletionAction).toHaveBeenCalledWith({
      tenantId: TENANT,
      reason: "The owner called",
    });
  });

  it("only Super Admins cancel", () => {
    render(<DeletionPanel tenantId={TENANT} data={data()} canChange={false} />);
    expect(screen.queryByRole("button", { name: "Cancel the deletion" })).toBeNull();
  });

  it("shows where a running one got to", () => {
    render(
      <DeletionPanel
        tenantId={TENANT}
        data={data({
          status: "deleting",
          startedAt: "2027-02-17T10:00:00Z",
          stage: "files",
          attempts: 2,
          lastError: "Waiting for razorpay to stop renewing the plan.",
        })}
        canChange
      />,
    );
    expect(screen.getByText("Files · attempt 2")).toBeTruthy();
    expect(screen.getByText("Waiting for razorpay to stop renewing the plan.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel the deletion" })).toBeNull();
  });

  it("sums up a finished one", () => {
    render(
      <DeletionPanel
        tenantId={TENANT}
        data={data({
          status: "deleted",
          completedAt: "2027-02-17T11:00:00Z",
          retainUntil: "2035-02-17T11:00:00Z",
          summary: {
            deleted: { customers: 40, appointments: 60 },
            kept: { invoices: 12, payments: 10 },
            files: { "tenant-files": 3 },
          },
        })}
        canChange
      />,
    );
    expect(screen.getByText("100 rows · 3 files")).toBeTruthy();
    expect(screen.getByText(/^22 rows until /)).toBeTruthy();
  });
});
