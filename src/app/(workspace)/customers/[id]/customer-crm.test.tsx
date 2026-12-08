/**
 * The customer page's notes, tags and history (Task 8.1) in a browser-like
 * DOM; the API is mocked.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiFetch } from "@/lib/query";
import type { CustomerNote, CustomerTimeline, Tag } from "@/modules/crm";

import { CustomerHistory } from "./customer-history";
import { CustomerNotes } from "./customer-notes";
import { CustomerTags } from "./customer-tags";

vi.mock("@/lib/query", async (original) => ({
  ...(await original<typeof import("@/lib/query")>()),
  apiFetch: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const fetchMock = vi.mocked(apiFetch);
const HEADERS = { "x-tenant-id": "t-1" };

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

const note = (id: string, body: string, extra: Partial<CustomerNote> = {}): CustomerNote => ({
  id,
  body,
  isPinned: false,
  authorName: "Tara",
  createdAt: "2026-12-01T05:00:00Z",
  updatedAt: "2026-12-01T05:00:00Z",
  ...extra,
});

beforeEach(() => {
  fetchMock.mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

describe("notes", () => {
  const renderNotes = (initial: CustomerNote[], can = true) =>
    wrap(
      <CustomerNotes
        tenantId="t-1"
        customerId="c-1"
        initial={initial}
        timeZone="Asia/Kolkata"
        canCreate={can}
        canUpdate={can}
        canDelete={can}
      />,
    );

  it("adds a pinned note at the top", async () => {
    renderNotes([note("n-1", "Prefers mornings")]);
    fetchMock.mockResolvedValueOnce(
      note("n-2", "Allergic to nuts", { isPinned: true, createdAt: "2026-12-08T05:00:00Z" }),
    );
    fireEvent.change(screen.getByLabelText("New note"), {
      target: { value: "Allergic to nuts" },
    });
    fireEvent.click(screen.getByLabelText("Pin to the top"));
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));

    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Notes" })).getAllByRole("listitem"),
      ).toHaveLength(2),
    );
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/customers/c-1/notes", {
      method: "POST",
      headers: HEADERS,
      json: { body: "Allergic to nuts", isPinned: true },
    });
    const [first] = within(screen.getByRole("list", { name: "Notes" })).getAllByRole("listitem");
    expect(first.textContent).toContain("Pinned");
    expect(first.textContent).toContain("Allergic to nuts");
    expect((screen.getByLabelText("New note") as HTMLTextAreaElement).value).toBe("");
    expect(toast.success).toHaveBeenCalledWith("Note added.");
  });

  it("edits, unpins and deletes", async () => {
    renderNotes([note("n-1", "Prefers mornings", { isPinned: true })]);

    fetchMock.mockResolvedValueOnce(note("n-1", "Prefers evenings", { isPinned: true }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Prefers evenings" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Prefers evenings");
    expect(fetchMock).toHaveBeenLastCalledWith("/api/v1/customers/c-1/notes/n-1", {
      method: "PATCH",
      headers: HEADERS,
      json: { body: "Prefers evenings" },
    });

    fetchMock.mockResolvedValueOnce(note("n-1", "Prefers evenings"));
    fireEvent.click(screen.getByRole("button", { name: "Unpin" }));
    await screen.findByRole("button", { name: "Pin" });
    expect(screen.queryByText("Pinned")).toBeNull();

    fetchMock.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }),
    );
    await screen.findByText("No notes yet.");
    expect(fetchMock).toHaveBeenLastCalledWith("/api/v1/customers/c-1/notes/n-1", {
      method: "DELETE",
      headers: HEADERS,
    });
  });

  it("only shows them to someone who may only read", () => {
    renderNotes([note("n-1", "Prefers mornings")], false);
    expect(screen.getByText("Prefers mornings")).toBeTruthy();
    expect(screen.queryByLabelText("New note")).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });
});

describe("tags", () => {
  const VIP: Tag = { id: "tag-1", name: "VIP" };
  const REGULAR: Tag = { id: "tag-2", name: "Regular" };

  it("adds a tag (offering the business's others) and removes one", async () => {
    wrap(
      <CustomerTags
        tenantId="t-1"
        customerId="c-1"
        initial={[VIP]}
        suggestions={[VIP, REGULAR]}
        canEdit
      />,
    );
    const input = screen.getByLabelText("Add a tag");
    const options = [...document.querySelectorAll("datalist option")].map((o) =>
      o.getAttribute("value"),
    );
    expect(options).toEqual(["Regular"]);

    fetchMock.mockResolvedValueOnce({ data: [REGULAR, VIP] });
    fireEvent.change(input, { target: { value: "  Regular " } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await screen.findByRole("button", { name: "Remove tag Regular" });
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/customers/c-1/tags", {
      method: "PUT",
      headers: HEADERS,
      json: { tags: ["VIP", "Regular"] },
    });

    fetchMock.mockResolvedValueOnce({ data: [REGULAR] });
    fireEvent.click(screen.getByRole("button", { name: "Remove tag VIP" }));
    await waitFor(() => expect(screen.queryByText("VIP")).toBeNull());
    expect(fetchMock).toHaveBeenLastCalledWith("/api/v1/customers/c-1/tags", {
      method: "PUT",
      headers: HEADERS,
      json: { tags: ["Regular"] },
    });
  });

  it("says why when the tags can't be saved", async () => {
    wrap(<CustomerTags tenantId="t-1" customerId="c-1" initial={[]} suggestions={[]} canEdit />);
    fetchMock.mockRejectedValueOnce(
      new ApiError(422, {
        code: "VALIDATION_FAILED",
        message: "A business can have at most 200 tags; delete some first.",
      }),
    );
    fireEvent.change(screen.getByLabelText("Add a tag"), { target: { value: "New" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "A business can have at most 200 tags; delete some first.",
      ),
    );
    expect(screen.getByText("No tags yet.")).toBeTruthy();
  });
});

describe("history", () => {
  const timeline: CustomerTimeline = {
    data: [
      {
        kind: "appointment",
        id: "a-2",
        at: "2026-12-14T04:30:00Z",
        endAt: "2026-12-14T05:30:00Z",
        status: "booked",
        upcoming: true,
        branchName: "Main",
        services: [{ name: "Massage", staffName: "Asha" }],
      },
      {
        kind: "invoice",
        id: "i-1",
        at: "2026-12-01T06:00:00Z",
        invoiceNumber: "INV/26-27/0001",
        status: "partially_paid",
        grandTotal: 1770,
        amountPaid: 1000,
        branchName: "Main",
        appointmentId: "a-1",
      },
    ],
    next: { before: "2026-12-01T06:00:00Z", beforeId: "i-1" },
  };

  it("lists the latest first and loads the earlier ones", async () => {
    wrap(
      <CustomerHistory
        tenantId="t-1"
        customerId="c-1"
        initial={timeline}
        currency="INR"
        timeZone="Asia/Kolkata"
      />,
    );
    const items = () =>
      within(screen.getByRole("list", { name: "History" })).getAllByRole("listitem");
    expect(items()[0].textContent).toContain("Massage with Asha at Main · Upcoming");
    expect(items()[0].textContent).toContain("Mon, 14 Dec 2026, 10:00 am");
    expect(items()[1].textContent).toContain(
      "Invoice INV/26-27/0001 for ₹1,770 at Main · Partly paid, ₹770 due",
    );
    expect(screen.getByRole("link", { name: "Invoice INV/26-27/0001" }).getAttribute("href")).toBe(
      "/invoices/i-1",
    );

    fetchMock.mockResolvedValueOnce({
      data: [{ kind: "customer_added", id: "c-1", at: "2026-11-01T06:00:00Z", source: "pos" }],
      next: null,
    });
    fireEvent.click(screen.getByRole("button", { name: "Show earlier" }));
    await waitFor(() => expect(items()).toHaveLength(3));
    expect(items()[2].textContent).toContain("Added at the billing counter");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/customers/c-1/timeline?before=2026-12-01T06%3A00%3A00Z&beforeId=i-1",
      { headers: HEADERS },
    );
    expect(screen.queryByRole("button", { name: "Show earlier" })).toBeNull();
  });
});
