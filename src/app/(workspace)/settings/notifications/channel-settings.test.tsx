/**
 * The business's channels (Task 10.2) in a browser-like DOM. The API is a
 * stand-in; the component is real.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/query";

import { ChannelSettings, usageText, type ChannelRow } from "./channel-settings";

vi.mock("@/lib/query", async (original) => ({
  ...(await original<typeof import("@/lib/query")>()),
  apiFetch: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const fetchMock = vi.mocked(apiFetch);

const ROWS: ChannelRow[] = [
  { channel: "email", enabled: true, remindersReady: true, available: true },
  { channel: "sms", enabled: false, remindersReady: false, available: true },
  { channel: "whatsapp", enabled: false, remindersReady: false, available: false },
];

const withQueries = (ui: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;

beforeEach(() => {
  fetchMock.mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

describe("ChannelSettings", () => {
  it("says what each channel needs, and can't turn on one the platform can't send on", () => {
    withQueries(<ChannelSettings tenantId="t-1" initial={ROWS} canEdit />);
    expect(box("Email").checked).toBe(true);
    expect(box("SMS").disabled).toBe(false);
    expect(box("WhatsApp").disabled).toBe(true);
    expect(screen.getByText(/Not set up on MakerZone yet/).id).toBe("channel-whatsapp-help");
    expect(screen.getByText(/wait for their template/).id).toBe("channel-sms-help");
  });

  it("saves a change at once and shows what was saved", async () => {
    fetchMock.mockResolvedValue({ data: [ROWS[0], { ...ROWS[1], enabled: true }, ROWS[2]] });
    withQueries(<ChannelSettings tenantId="t-1" initial={ROWS} canEdit />);

    fireEvent.click(box("SMS"));
    await waitFor(() => expect(box("SMS").checked).toBe(true));
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/notification-settings", {
      method: "PATCH",
      headers: { "x-tenant-id": "t-1" },
      json: { channel: "sms", enabled: true },
    });
    expect(toast.success).toHaveBeenCalledWith("SMS turned on. Upcoming reminders follow.");
  });

  it("keeps the old value and says why when the change is refused", async () => {
    fetchMock.mockRejectedValue(new Error("This business is not active."));
    withQueries(<ChannelSettings tenantId="t-1" initial={ROWS} canEdit />);

    fireEvent.click(box("Email"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("This business is not active."));
    expect(box("Email").checked).toBe(true);
  });

  it("shows what SMS and WhatsApp have left this month", () => {
    withQueries(
      <ChannelSettings
        tenantId="t-1"
        canEdit
        initial={[
          ROWS[0]!,
          { ...ROWS[1]!, usage: { used: 120, allowance: 500, credits: 40 } },
          { ...ROWS[2]!, usage: { used: 0, allowance: 0, credits: 0 } },
        ]}
      />,
    );
    expect(document.getElementById("channel-sms-usage")?.textContent).toBe(
      "This month: 120 of 500 included · 40 credits left",
    );
    expect(document.getElementById("channel-whatsapp-usage")?.textContent).toBe(
      "Not included in your plan, and no credits: these messages aren't sent.",
    );
    expect(document.getElementById("channel-email-usage")).toBeNull();
  });

  it("says when a channel is paused, and when there is no limit", () => {
    expect(usageText({ used: 512, allowance: 500, credits: 0 })).toBe(
      "This month: 500 of 500 included, and no credits left: these messages are paused until next month.",
    );
    expect(usageText({ used: 512, allowance: 500, credits: 1 })).toBe(
      "This month: 500 of 500 included · 1 credit left",
    );
    expect(usageText({ used: 2500, allowance: null, credits: 0 })).toBe(
      "This month: 2,500 sent. Your plan has no limit.",
    );
    expect(usageText({ used: 0, allowance: 0, credits: 1200 })).toBe(
      "Not included in your plan: 1,200 credits left.",
    );
  });

  it("is read-only without the permission", () => {
    withQueries(<ChannelSettings tenantId="t-1" initial={ROWS} canEdit={false} />);
    expect(screen.getAllByRole("checkbox").every((b) => (b as HTMLInputElement).disabled)).toBe(
      true,
    );
  });
});
