/**
 * The feedback page's parts (Task 11.7) in a browser-like DOM; the server
 * action is mocked.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Feedback } from "@/modules/crm";

import { saveFeedbackSettingsAction } from "./actions";
import { FeedbackList } from "./feedback-list";
import { FeedbackSettingsForm } from "./feedback-settings-form";

vi.mock("./actions", () => ({ saveFeedbackSettingsAction: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const save = vi.mocked(saveFeedbackSettingsAction);

beforeEach(() => {
  save.mockReset();
  vi.mocked(toast.success).mockReset();
});

describe("FeedbackSettingsForm", () => {
  it("turns asking on, some hours after the visit", async () => {
    render(<FeedbackSettingsForm initial={{ enabled: false, delayHours: 2 }} />);
    const hours = screen.getByLabelText("Hours after the visit") as HTMLInputElement;
    expect(hours.disabled).toBe(true);
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Ask customers for feedback after a completed visit" }),
    );
    fireEvent.change(hours, { target: { value: "4" } });
    save.mockResolvedValueOnce({ ok: true, data: undefined });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Customers will be asked for feedback."),
    );
    expect(save).toHaveBeenCalledWith({ enabled: true, delayHours: 4 });
  });

  it("shows the reason it wasn't saved", async () => {
    render(<FeedbackSettingsForm initial={{ enabled: true, delayHours: 2 }} />);
    fireEvent.change(screen.getByLabelText("Hours after the visit"), { target: { value: "99" } });
    save.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "VALIDATION_FAILED",
        message: "Some fields are invalid.",
        requestId: "req-1",
        issues: [{ path: "delayHours", message: "Choose 0 to 72 hours." }],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Choose 0 to 72 hours.")).toBeTruthy();
  });
});

describe("FeedbackList", () => {
  const answer: Feedback = {
    id: "f-1",
    customerId: "c-1",
    customerName: "Priya",
    rating: 4,
    comment: "Lovely colour",
    submittedAt: "2026-12-28T10:00:00Z",
    visitAt: "2026-12-28T05:00:00Z",
    services: "Cut, Colour",
    branchName: "Indiranagar",
  };

  it("shows each answer with its visit", () => {
    render(<FeedbackList items={[answer]} timeZone="Asia/Kolkata" />);
    const [item] = within(screen.getByRole("list", { name: "Feedback" })).getAllByRole("listitem");
    expect(item.textContent).toContain("★★★★☆");
    expect(item.textContent).toContain("4 out of 5");
    expect(item.textContent).toContain("Good");
    expect(item.textContent).toContain("Lovely colour");
    expect(item.textContent).toContain("Cut, Colour at Indiranagar, 28 Dec 2026");
    expect(screen.getByRole("link", { name: "Priya" }).getAttribute("href")).toBe("/customers/c-1");
  });

  it("leaves the customer out on their own page", () => {
    render(<FeedbackList items={[answer]} timeZone="Asia/Kolkata" showCustomer={false} />);
    expect(screen.queryByRole("link", { name: "Priya" })).toBeNull();
  });
});
