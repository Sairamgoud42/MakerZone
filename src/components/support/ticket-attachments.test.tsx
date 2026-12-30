/** A ticket's files as each side sees them (Task 12.2). */
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { TicketAttachment } from "@/modules/support";

import { TicketAttachments } from "./ticket-attachments";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const file = (over: Partial<TicketAttachment>): TicketAttachment => ({
  id: "a-1",
  name: "blank calendar.png",
  mime: "image/png",
  sizeBytes: 2048,
  authorType: "member",
  authorName: "Sam Staff",
  isInternal: false,
  createdAt: "2026-12-30T05:00:00Z",
  ...over,
});

const BASE = "/api/v1/support/tickets/k-1";

describe("TicketAttachments", () => {
  it("lists the files with links that go through the API", () => {
    render(
      <TicketAttachments
        attachments={[
          file({}),
          file({
            id: "a-2",
            name: "fix.pdf",
            mime: "application/pdf",
            authorType: "support",
            authorName: "MakerZone support",
          }),
        ]}
        side="member"
        timeZone="Asia/Kolkata"
        apiBase={BASE}
        tenantId="t-1"
        canAdd
      />,
    );
    const items = within(screen.getByRole("list", { name: "Files" })).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain("2 KB · Sam Staff · 30 Dec 2026, 10:30 am");
    expect(items[1]?.textContent).toContain("MakerZone support");
    expect(
      within(items[0] as HTMLElement)
        .getByRole("link", { name: "blank calendar.png" })
        .getAttribute("href"),
    ).toBe(`${BASE}/attachments/a-1/content`);
    expect(screen.getByRole("link", { name: "Download fix.pdf" }).getAttribute("href")).toBe(
      `${BASE}/attachments/a-2/content?download=1`,
    );
    expect(screen.getByRole("button", { name: "Attach files" })).toBeDefined();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("shows support which files are internal, and lets it add more", () => {
    render(
      <TicketAttachments
        attachments={[file({ authorType: "support", authorName: "Priya", isInternal: true })]}
        side="support"
        timeZone="Asia/Kolkata"
        apiBase="/api/v1/admin/support/tickets/k-1"
        canAdd
      />,
    );
    expect(screen.getByText(/Internal: the business doesn.t see this/)).toBeDefined();
    expect(
      screen.getByRole("checkbox", { name: "Internal: only support sees them" }),
    ).toBeDefined();
  });

  it("says when there are none, and takes no more on a full or closed ticket", () => {
    const { rerender } = render(
      <TicketAttachments
        attachments={[]}
        side="member"
        timeZone="Asia/Kolkata"
        apiBase={BASE}
        canAdd={false}
      />,
    );
    expect(screen.getByText("No files yet.")).toBeDefined();
    expect(screen.queryByRole("button")).toBeNull();

    rerender(
      <TicketAttachments
        attachments={Array.from({ length: 20 }, (_, i) => file({ id: `a-${i}` }))}
        side="member"
        timeZone="Asia/Kolkata"
        apiBase={BASE}
        canAdd
      />,
    );
    expect(
      (screen.getByRole("button", { name: "Attach files" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText("This ticket has its 20 files.")).toBeDefined();
  });
});
