/**
 * The customer page's contact history (Task 11.6) in a browser-like DOM; the
 * API is mocked.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiFetch } from "@/lib/query";
import type { CommunicationItem, CustomerCommunications as Page } from "@/modules/crm";

import { CustomerCommunications, contactTitle } from "./customer-communications";

vi.mock("@/lib/query", async (original) => ({
  ...(await original<typeof import("@/lib/query")>()),
  apiFetch: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const fetchMock = vi.mocked(apiFetch);
const HEADERS = { "x-tenant-id": "t-1" };
const BASE = "/api/v1/customers/c-1/communications";

const reminder: CommunicationItem = {
  kind: "message",
  id: "n-1",
  at: "2026-12-14T04:30:00Z",
  channel: "sms",
  eventKey: "appointment.reminder",
  status: "delivered",
  to: "+919800000001",
};
const call = (id: string, extra: Partial<CommunicationItem> = {}): CommunicationItem =>
  ({
    kind: "contact",
    id,
    at: "2026-12-13T09:00:00Z",
    channel: "call",
    direction: "outbound",
    outcome: "reached",
    note: "Booked the facial",
    by: "Sita",
    mine: true,
    ...extra,
  }) as CommunicationItem;

const show = (initial: Page, props: { canLog?: boolean; canRemoveAny?: boolean } = {}) =>
  render(
    <CustomerCommunications
      tenantId="t-1"
      customerId="c-1"
      initial={initial}
      timeZone="Asia/Kolkata"
      canLog={props.canLog ?? true}
      canRemoveAny={props.canRemoveAny ?? false}
    />,
  );
const items = () =>
  within(screen.getByRole("list", { name: "Contact history" })).getAllByRole("listitem");

beforeEach(() => {
  fetchMock.mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

describe("CustomerCommunications", () => {
  it("names each kind of contact", () => {
    expect(contactTitle({ channel: "call", direction: "inbound" })).toBe("Call received");
    expect(contactTitle({ channel: "whatsapp", direction: "outbound" })).toBe("WhatsApp sent");
    expect(contactTitle({ channel: "email", direction: "inbound" })).toBe("Email received");
    expect(contactTitle({ channel: "in_person", direction: "inbound" })).toBe("They came in");
    expect(contactTitle({ channel: "other", direction: "outbound" })).toBe("Other contact");
  });

  it("shows what was sent and what was logged, latest first", () => {
    show({ data: [reminder, call("k-1")], next: null });
    expect(items()[0].textContent).toContain("Mon, 14 Dec 2026, 10:00 am");
    expect(items()[0].textContent).toContain(
      "SMS: Appointment reminder to +91 98000 00001 · Delivered",
    );
    expect(items()[1].textContent).toContain("Call made · Spoke to them · logged by Sita");
    expect(items()[1].textContent).toContain("Booked the facial");
    expect(screen.queryByRole("button", { name: "Show earlier" })).toBeNull();
  });

  it("says when there is nothing yet", () => {
    show({ data: [], next: null }, { canLog: false });
    expect(screen.getByText("Nothing sent or logged yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Log a call or contact" })).toBeNull();
  });

  it("loads the page before", async () => {
    show({ data: [reminder], next: { before: "2026-12-14T04:30:00Z", beforeId: "n-1" } });
    fetchMock.mockResolvedValueOnce({ data: [call("k-1")], next: null });
    fireEvent.click(screen.getByRole("button", { name: "Show earlier" }));
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(fetchMock).toHaveBeenCalledWith(`${BASE}?before=2026-12-14T04%3A30%3A00Z&beforeId=n-1`, {
      headers: HEADERS,
    });
    expect(screen.queryByRole("button", { name: "Show earlier" })).toBeNull();
  });

  it("removes one the caller logged, after asking", async () => {
    show({ data: [call("k-1"), call("k-2", { mine: false, by: "Asha" })], next: null });
    const removes = screen.getAllByRole("button", { name: "Remove" });
    expect(removes).toHaveLength(1);
    fireEvent.click(removes[0]);
    expect(screen.getByText("Remove this from the history?")).toBeTruthy();
    fetchMock.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(fetchMock).toHaveBeenCalledWith(`${BASE}/k-1`, { method: "DELETE", headers: HEADERS });
    expect(items()[0].textContent).toContain("logged by Asha");
    expect(toast.success).toHaveBeenCalledWith("Removed from the history.");
  });

  it("lets a manager remove anyone's", () => {
    show({ data: [call("k-2", { mine: false })], next: null }, { canRemoveAny: true });
    expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
  });

  it("logs a call at the business's time, then shows the history again", async () => {
    show({ data: [reminder], next: null });
    fireEvent.click(screen.getByRole("button", { name: "Log a call or contact" }));
    const form = within(screen.getByRole("form", { name: "Log a call or contact" }));
    fireEvent.change(form.getByLabelText("Who started it"), { target: { value: "inbound" } });
    fireEvent.change(form.getByLabelText("How it went"), { target: { value: "left_message" } });
    fireEvent.change(form.getByLabelText("Date"), { target: { value: "2026-12-28" } });
    fireEvent.change(form.getByLabelText("Time"), { target: { value: "10:00" } });
    fireEvent.change(form.getByLabelText("Note"), { target: { value: "Wants a call back" } });
    fetchMock
      .mockResolvedValueOnce({ id: "k-9" })
      .mockResolvedValueOnce({ data: [call("k-9"), reminder], next: null });
    fireEvent.click(form.getByRole("button", { name: "Add to history" }));
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(fetchMock).toHaveBeenNthCalledWith(1, BASE, {
      method: "POST",
      headers: HEADERS,
      json: {
        channel: "call",
        direction: "inbound",
        outcome: "left_message",
        note: "Wants a call back",
        contactedAt: "2026-12-28T04:30:00.000Z",
      },
    });
    expect(fetchMock).toHaveBeenNthCalledWith(2, BASE, { headers: HEADERS });
    expect(toast.success).toHaveBeenCalledWith("Added to the history.");
    expect(screen.queryByRole("form", { name: "Log a call or contact" })).toBeNull();
  });

  it("asks how a call went only for a call", () => {
    show({ data: [], next: null });
    fireEvent.click(screen.getByRole("button", { name: "Log a call or contact" }));
    const form = within(screen.getByRole("form", { name: "Log a call or contact" }));
    expect(form.getByLabelText("How it went")).toBeTruthy();
    fireEvent.change(form.getByLabelText("How"), { target: { value: "email" } });
    expect(form.queryByLabelText("How it went")).toBeNull();
  });

  it("keeps the form open with the reason when it isn't logged", async () => {
    show({ data: [], next: null });
    fireEvent.click(screen.getByRole("button", { name: "Log a call or contact" }));
    fetchMock.mockRejectedValueOnce(
      new ApiError(422, {
        code: "VALIDATION_FAILED",
        message: "Contacted_at: at most a year ago.",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add to history" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Contacted_at: at most a year ago.",
    );
    expect(screen.getByRole("form", { name: "Log a call or contact" })).toBeTruthy();
  });
});
