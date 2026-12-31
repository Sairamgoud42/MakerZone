/** The customer's consent record (Task 12.8) in a browser-like DOM. */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { ConsentEvent } from "@/modules/privacy";

import { CustomerConsent } from "./customer-consent";

const event = (over: Partial<ConsentEvent> = {}): ConsentEvent => ({
  purpose: "marketing",
  granted: true,
  source: "staff",
  recordedBy: "Gita",
  recordedAt: "2027-01-19T04:30:00Z",
  ...over,
});

describe("CustomerConsent", () => {
  it("shows the consent now and each change, newest first", () => {
    render(
      <CustomerConsent
        timeZone="Asia/Kolkata"
        history={{
          marketing: { granted: false, source: "link", since: null },
          events: [
            event({
              granted: false,
              source: "link",
              recordedBy: null,
              recordedAt: "2027-01-20T04:30:00Z",
            }),
            event({ purpose: "whatsapp", granted: false, source: "reply", recordedBy: null }),
            event(),
          ],
        }}
      />,
    );
    const record = screen.getByTestId("consent-record");
    expect(record.textContent).toContain("Offers and greetings: not agreed");
    const items = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(items[0]).toContain("Offers and greetings: withdrawn");
    expect(items[0]).toContain("From a message's link");
    expect(items[1]).toContain("WhatsApp: withdrawn");
    expect(items[1]).toContain("Replied STOP");
    expect(items[2]).toContain("Recorded by the team (Gita)");
    expect(items[2]).toContain("19 Jan 2027");
  });

  it("says how consent was given, and when nothing is recorded", () => {
    render(
      <CustomerConsent
        timeZone="Asia/Kolkata"
        history={{
          marketing: { granted: true, source: "booking", since: "2027-01-19T04:30:00Z" },
          events: [],
        }}
      />,
    );
    expect(screen.getByTestId("consent-record").textContent).toContain(
      "Offers and greetings: agreed (when booking online, 19 Jan 2027",
    );
    expect(screen.getByText("No changes recorded yet.")).toBeTruthy();
  });

  it("lists the latest ten", () => {
    render(
      <CustomerConsent
        timeZone="Asia/Kolkata"
        history={{
          marketing: { granted: true, source: "staff", since: null },
          events: Array.from({ length: 12 }, () => event()),
        }}
      />,
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    expect(screen.getByText(/And 2 earlier changes/)).toBeTruthy();
  });
});
