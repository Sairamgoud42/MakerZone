/**
 * What a customer accepts (Task 10.2) in a browser-like DOM. The API is a
 * stand-in; the component is real.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/query";

import { CustomerMessages, type CustomerChannelRow } from "./customer-messages";

vi.mock("@/lib/query", async (original) => ({
  ...(await original<typeof import("@/lib/query")>()),
  apiFetch: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const fetchMock = vi.mocked(apiFetch);

const DEFAULTS: CustomerChannelRow[] = [
  { channel: "email", accepted: true, recordedAt: null },
  { channel: "sms", accepted: true, recordedAt: null },
  { channel: "whatsapp", accepted: false, recordedAt: null },
];

const withQueries = (ui: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

const props = {
  tenantId: "t-1",
  customerId: "c-1",
  initial: DEFAULTS,
  hasEmail: false,
  hasPhone: true,
  timeZone: "Asia/Kolkata",
  canEdit: true,
};

const help = (channel: string) => document.getElementById(`customer-channel-${channel}-help`);

beforeEach(() => fetchMock.mockReset());

describe("CustomerMessages", () => {
  it("shows the defaults, and what can't reach the customer yet", () => {
    withQueries(<CustomerMessages {...props} />);
    expect(help("email")?.textContent).toBe("Sent unless they say no · no email address yet");
    expect(help("sms")?.textContent).toBe("Sent unless they say no");
    expect(help("whatsapp")?.textContent).toBe("Not asked yet");
  });

  it("records the customer's agreement, with the date", async () => {
    fetchMock.mockResolvedValue({
      data: [
        DEFAULTS[0],
        DEFAULTS[1],
        { ...DEFAULTS[2], accepted: true, recordedAt: "2026-12-23T06:00:00Z" },
      ],
    });
    withQueries(<CustomerMessages {...props} />);

    const whatsapp = screen.getByRole("checkbox", {
      name: "Agreed to appointment messages on WhatsApp",
    }) as HTMLInputElement;
    fireEvent.click(whatsapp);
    await waitFor(() => expect(whatsapp.checked).toBe(true));
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/customers/c-1/notification-channels", {
      method: "PATCH",
      headers: { "x-tenant-id": "t-1" },
      json: { channel: "whatsapp", accepted: true },
    });
    // The date's punctuation depends on the ICU version.
    expect(help("whatsapp")?.textContent).toMatch(/^Yes since 23.Dec.2026$/);
  });

  it("says when the customer asked to stop themselves", () => {
    const initial: CustomerChannelRow[] = [
      DEFAULTS[0],
      DEFAULTS[1],
      { channel: "whatsapp", accepted: false, recordedAt: "2026-12-24T06:00:00Z", source: "reply" },
    ];
    withQueries(<CustomerMessages {...props} initial={initial} />);
    expect(help("whatsapp")?.textContent).toMatch(/^No since 24.Dec.2026, at their request$/);
  });

  it("is read-only without the permission", () => {
    withQueries(<CustomerMessages {...props} canEdit={false} />);
    expect(screen.getAllByRole("checkbox").every((b) => (b as HTMLInputElement).disabled)).toBe(
      true,
    );
  });
});
