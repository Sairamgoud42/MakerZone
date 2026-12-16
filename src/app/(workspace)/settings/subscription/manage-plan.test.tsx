/**
 * Cancelling the plan and undoing that (Task 9.4) in a browser-like DOM. The
 * API is a stand-in; the components are real.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiFetch } from "@/lib/query";

import { CancelPlan, ResumePlan } from "./manage-plan";

vi.mock("@/lib/query", async (original) => ({
  ...(await original<typeof import("@/lib/query")>()),
  apiFetch: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const fetchMock = vi.mocked(apiFetch);
const ENDS = "2027-01-16T06:00:00Z";

const withQueries = (ui: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

beforeEach(() => {
  fetchMock.mockReset();
  refresh.mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

describe("CancelPlan", () => {
  it("asks first, then cancels at the period end", async () => {
    fetchMock.mockResolvedValue({ endsAt: ENDS });
    withQueries(<CancelPlan tenantId="t-1" planName="Growth" endsAt={ENDS} />);

    fireEvent.click(screen.getByRole("button", { name: "Cancel plan" }));
    const dialog = await screen.findByRole("dialog", { name: "Cancel the Growth plan?" });
    // The date's punctuation depends on the ICU version ("16 Jan 2027", "16-Jan-2027").
    expect(dialog.textContent).toMatch(/It ends on 16.Jan.2027 and won't renew/);
    expect(dialog.textContent).toContain("nothing is refunded");
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel plan" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/subscription/cancel", {
      method: "POST",
      headers: { "x-tenant-id": "t-1" },
    });
    expect(vi.mocked(toast.success).mock.calls[0]?.[0]).toMatch(
      /^Cancelled\. Your plan ends on 16.Jan.2027\.$/,
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("says a scheduled change won't happen", async () => {
    withQueries(
      <CancelPlan tenantId="t-1" planName="Growth" endsAt={ENDS} scheduledPlanName="Starter" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel plan" }));
    expect((await screen.findByRole("dialog")).textContent).toContain(
      "The change to the Starter plan won't happen.",
    );
  });

  it("keeps the plan when the owner changes their mind", async () => {
    withQueries(<CancelPlan tenantId="t-1" planName="Growth" endsAt={ENDS} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel plan" }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep the plan" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says why it couldn't cancel", async () => {
    fetchMock.mockRejectedValue(
      new ApiError(409, { code: "CONFLICT", message: "There is no paid plan to cancel." }),
    );
    withQueries(<CancelPlan tenantId="t-1" planName="Growth" endsAt={ENDS} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel plan" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel plan" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("There is no paid plan to cancel."),
    );
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("ResumePlan", () => {
  it("undoes the cancellation", async () => {
    fetchMock.mockResolvedValue({ resumed: true });
    withQueries(<ResumePlan tenantId="t-1" />);

    fireEvent.click(screen.getByRole("button", { name: "Undo the cancellation" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/subscription/resume", {
      method: "POST",
      headers: { "x-tenant-id": "t-1" },
    });
    expect(toast.success).toHaveBeenCalledWith("Cancellation undone: your plan continues.");
  });

  it("says why it couldn't", async () => {
    fetchMock.mockRejectedValue(
      new ApiError(409, { code: "CONFLICT", message: "There is no cancellation to undo." }),
    );
    withQueries(<ResumePlan tenantId="t-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Undo the cancellation" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("There is no cancellation to undo."),
    );
  });
});
