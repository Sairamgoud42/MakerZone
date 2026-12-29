/**
 * The customer's feedback form (Task 11.7) in a browser-like DOM; the API is
 * mocked.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiFetch } from "@/lib/query";
import type { FeedbackRequest } from "@/modules/crm";

import { FeedbackForm } from "./feedback-form";

vi.mock("@/lib/query", async (original) => ({
  ...(await original<typeof import("@/lib/query")>()),
  apiFetch: vi.fn(),
}));

const fetchMock = vi.mocked(apiFetch);
const TOKEN = "Xy7Qp2Lm9Rt4Vb6Nc8Kd1Hf3Gj5Sw0Za";
const request: FeedbackRequest = {
  businessName: "Glow",
  branchName: "Indiranagar",
  date: "Monday, 28 December 2026",
  services: "Cut",
  rating: null,
  comment: null,
  submittedAt: null,
  expiresAt: "2027-01-27T08:00:00Z",
  open: true,
};

beforeEach(() => fetchMock.mockReset());

describe("FeedbackForm", () => {
  it("sends the stars and the comment, then thanks the customer", async () => {
    render(<FeedbackForm token={TOKEN} initial={request} />);
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    expect(screen.getByRole("alert").textContent).toBe("Choose 1 to 5 stars.");
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("radio", { name: "4 stars: Good" }));
    expect(screen.getByText("Good")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Anything you'd like to tell us? (optional)"), {
      target: { value: "Lovely cut" },
    });
    fetchMock.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Thank you"));
    expect(fetchMock).toHaveBeenCalledWith(`/api/public/feedback/${TOKEN}`, {
      method: "POST",
      json: { rating: 4, comment: "Lovely cut" },
    });
    expect(screen.getByRole("status").textContent).toContain(
      "You rated this visit 4 out of 5: “Lovely cut”",
    );
  });

  it("shows an answer already given, which can be changed", () => {
    render(
      <FeedbackForm
        token={TOKEN}
        initial={{ ...request, rating: 5, submittedAt: "2026-12-28T10:00:00Z" }}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("You rated this visit 5 out of 5.");
    fireEvent.click(screen.getByRole("button", { name: "Change my answer" }));
    expect(
      (screen.getByRole("radio", { name: "5 stars: Excellent" }) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("explains a closed link", () => {
    render(<FeedbackForm token={TOKEN} initial={{ ...request, open: false }} />);
    expect(
      screen.getByText("This link has expired, so feedback for this visit is closed."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send feedback" })).toBeNull();
  });

  it("shows why an answer wasn't taken", async () => {
    render(<FeedbackForm token={TOKEN} initial={request} />);
    fireEvent.click(screen.getByRole("radio", { name: "2 stars: Not great" }));
    fetchMock.mockRejectedValueOnce(
      new ApiError(409, { code: "CONFLICT", message: "This link has expired." }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This link has expired.");
  });
});
