/**
 * Opening, answering and rating a support ticket (Task 12.1) in a
 * browser-like DOM; the server actions are mocked.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTicketAction, rateTicketAction, replyTicketAction } from "./actions";
import { RatingForm, ReplyForm } from "./[id]/ticket-forms";
import { NewTicketForm } from "./new/new-ticket-form";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("./actions", () => ({
  createTicketAction: vi.fn(),
  replyTicketAction: vi.fn(),
  rateTicketAction: vi.fn(),
  closeTicketAction: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const K = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";
const refused = (issues: { path: string; message: string }[]) => ({
  ok: false as const,
  error: {
    code: "VALIDATION_FAILED" as const,
    message: "Some fields are invalid.",
    issues,
    requestId: "r-1",
  },
});

beforeEach(() => {
  vi.mocked(createTicketAction).mockReset();
  vi.mocked(replyTicketAction).mockReset();
  vi.mocked(rateTicketAction).mockReset();
  vi.mocked(toast.success).mockReset();
  push.mockReset();
});

describe("NewTicketForm", () => {
  it("sends the ticket and opens it", async () => {
    vi.mocked(createTicketAction).mockResolvedValueOnce({ ok: true, data: K });
    render(<NewTicketForm />);
    expect(screen.getByText("We reply within 24 hours.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("What is it about?"), { target: { value: "billing" } });
    fireEvent.change(screen.getByLabelText("How urgent?"), { target: { value: "urgent" } });
    expect(screen.getByText("We reply within 4 hours.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Wrong GSTIN" } });
    fireEvent.change(screen.getByLabelText("What's happening?"), {
      target: { value: "Our GSTIN changed." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send to support" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/support/${K}`));
    expect(createTicketAction).toHaveBeenCalledWith({
      category: "billing",
      priority: "urgent",
      subject: "Wrong GSTIN",
      body: "Our GSTIN changed.",
    });
  });

  it("shows what was refused next to each field", async () => {
    vi.mocked(createTicketAction).mockResolvedValueOnce(
      refused([
        { path: "category", message: "Choose what it is about." },
        { path: "body", message: "Write a message." },
      ]),
    );
    render(<NewTicketForm />);
    fireEvent.click(screen.getByRole("button", { name: "Send to support" }));

    expect(await screen.findByText("Choose what it is about.")).toBeTruthy();
    expect(screen.getByText("Write a message.")).toBeTruthy();
    expect(screen.getByLabelText("What's happening?").getAttribute("aria-invalid")).toBe("true");
    expect(push).not.toHaveBeenCalled();
  });
});

describe("ReplyForm", () => {
  it("sends a reply and empties the box", async () => {
    vi.mocked(replyTicketAction).mockResolvedValueOnce({ ok: true, data: undefined });
    render(<ReplyForm ticketId={K} reopens={false} />);
    const box = screen.getByLabelText("Your reply") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "It's right now." } });
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Reply sent."));
    expect(replyTicketAction).toHaveBeenCalledWith(K, { body: "It's right now." });
    expect(box.value).toBe("");
  });

  it("says a reply opens a resolved ticket again", async () => {
    vi.mocked(replyTicketAction).mockResolvedValueOnce({ ok: true, data: undefined });
    render(<ReplyForm ticketId={K} reopens />);
    expect(screen.getByText("It's resolved. Replying opens it again.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Your reply"), { target: { value: "One more thing" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Reply sent. The ticket is open again."),
    );
  });

  it("shows why a reply was refused", async () => {
    vi.mocked(replyTicketAction).mockResolvedValueOnce({
      ok: false,
      error: {
        code: "CONFLICT",
        message: "This ticket is closed; open a new one.",
        requestId: "r-2",
      },
    });
    render(<ReplyForm ticketId={K} reopens={false} />);
    fireEvent.change(screen.getByLabelText("Your reply"), { target: { value: "Hello?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    expect(await screen.findByText("This ticket is closed; open a new one.")).toBeTruthy();
  });
});

describe("RatingForm", () => {
  it("rates the help with an optional comment", async () => {
    vi.mocked(rateTicketAction).mockResolvedValue({ ok: true, data: undefined });
    render(<RatingForm ticketId={K} rating={null} comment={null} />);
    const send = screen.getByRole("button", { name: "Send rating" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);

    fireEvent.click(screen.getByLabelText("4 of 5"));
    fireEvent.click(send);
    await waitFor(() => expect(rateTicketAction).toHaveBeenCalledWith(K, { rating: 4 }));

    fireEvent.click(screen.getByLabelText("5 of 5"));
    fireEvent.change(screen.getByLabelText("Anything to add? (optional)"), {
      target: { value: "Quick, thanks" },
    });
    fireEvent.click(send);
    await waitFor(() =>
      expect(rateTicketAction).toHaveBeenLastCalledWith(K, { rating: 5, comment: "Quick, thanks" }),
    );
    expect(toast.success).toHaveBeenCalledWith("Thanks for telling us.");
  });

  it("starts from the rating given", () => {
    render(<RatingForm ticketId={K} rating={3} comment="Slow" />);
    expect((screen.getByLabelText("3 of 5") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("button", { name: "Change rating" })).toBeTruthy();
  });
});
