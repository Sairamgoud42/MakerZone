/** A support ticket's conversation and history as each side sees it (Task 12.1). */
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { TicketEvent, TicketMessage } from "@/modules/support";

import { TicketStatusBadge } from "./ticket-status";
import { TicketThread, eventText } from "./ticket-thread";

const message = (over: Partial<TicketMessage>): TicketMessage => ({
  id: "m",
  authorType: "member",
  authorName: "Sam Staff",
  body: "Hello",
  isInternal: false,
  createdAt: "2026-12-30T05:00:00Z",
  ...over,
});
const event = (over: Partial<TicketEvent>): TicketEvent => ({
  event: "status",
  from: "open",
  to: "pending_customer",
  actorType: "support",
  createdAt: "2026-12-30T06:00:00Z",
  ...over,
});

describe("TicketThread", () => {
  it("puts messages and what happened in order, in the given time zone", () => {
    render(
      <TicketThread
        side="member"
        timeZone="Asia/Kolkata"
        messages={[
          message({
            id: "m-2",
            authorType: "support",
            authorName: "MakerZone support",
            body: "Fixed.",
            createdAt: "2026-12-30T06:00:00Z",
          }),
          message({ id: "m-1", body: "Our GSTIN changed." }),
        ]}
        events={[
          event({
            event: "created",
            from: null,
            to: "open",
            actorType: "member",
            createdAt: "2026-12-30T05:00:00Z",
          }),
          event({ createdAt: "2026-12-30T06:00:01Z" }),
        ]}
      />,
    );
    const items = within(screen.getByRole("list", { name: "Conversation" })).getAllByRole(
      "listitem",
    );
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringContaining("Our GSTIN changed."),
      expect.stringContaining("Fixed."),
      expect.stringContaining("Now: Waiting on you"),
    ]);
    // 05:00 UTC is 10:30 in India.
    expect(items[0].textContent).toContain("10:30");
    expect(items[1].textContent).toContain("MakerZone support");
  });

  it("marks internal notes for support", () => {
    render(
      <TicketThread
        side="support"
        timeZone="Asia/Kolkata"
        messages={[
          message({
            authorType: "support",
            authorName: "Priya",
            isInternal: true,
            body: "Ask billing",
          }),
        ]}
        events={[]}
      />,
    );
    expect(screen.getByText("Internal note: the business doesn't see this")).toBeTruthy();
    expect(screen.getByText("Priya")).toBeTruthy();
  });
});

describe("eventText", () => {
  it("says what happened in words, for each side", () => {
    expect(eventText(event({ to: "pending_customer" }), "member")).toBe("Now: Waiting on you");
    expect(eventText(event({ to: "pending_customer" }), "support")).toBe(
      "Now: Waiting on the business",
    );
    expect(eventText(event({ to: "resolved" }), "member")).toBe(
      "MakerZone support marked it resolved",
    );
    expect(eventText(event({ to: "closed", actorType: "member" }), "support")).toBe("Closed");
    expect(eventText(event({ event: "priority", from: "normal", to: "urgent" }), "member")).toBe(
      "Priority: Normal → Urgent",
    );
    expect(eventText(event({ event: "assigned", from: null, to: "Priya" }), "support")).toBe(
      "Assigned to Priya",
    );
    expect(eventText(event({ event: "assigned", from: "Priya", to: null }), "support")).toBe(
      "Unassigned",
    );
    expect(
      eventText(event({ event: "rated", from: null, to: "5", actorType: "member" }), "support"),
    ).toBe("Rated 5 of 5");
  });
});

describe("TicketStatusBadge", () => {
  it("names the status for whoever is looking", () => {
    const { rerender } = render(<TicketStatusBadge status="pending_customer" side="member" />);
    expect(screen.getByText("Waiting on you")).toBeTruthy();
    rerender(<TicketStatusBadge status="pending_customer" side="support" />);
    expect(screen.getByText("Waiting on the business")).toBeTruthy();
  });
});
