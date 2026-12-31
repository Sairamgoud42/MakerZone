/**
 * The customer's message choices behind an unsubscribe link (Task 12.8) in a
 * browser-like DOM; the API is mocked.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiFetch } from "@/lib/query";
import type { ConsentPreferences } from "@/modules/privacy";

import { ConsentForm } from "./consent-form";

vi.mock("@/lib/query", async (original) => ({
  ...(await original<typeof import("@/lib/query")>()),
  apiFetch: vi.fn(),
}));

const fetchMock = vi.mocked(apiFetch);
const TOKEN = "Xy7Qp2Lm9Rt4Vb6Nc8Kd1Hf3Gj5Sw0Za";
const initial: ConsentPreferences = {
  businessName: "Glow",
  customerName: "Meena",
  marketing: true,
  channels: [
    { channel: "email", accepted: true },
    { channel: "whatsapp", accepted: true },
  ],
};

const checkbox = (name: RegExp) => screen.getByRole("checkbox", { name }) as HTMLInputElement;

beforeEach(() => {
  fetchMock.mockReset();
});

describe("ConsentForm", () => {
  it("unsubscribes from offers in one click", async () => {
    render(<ConsentForm token={TOKEN} initial={initial} />);
    expect(screen.getByText(/Hi Meena, choose what you'd like to get from Glow/)).toBeTruthy();
    fetchMock.mockResolvedValueOnce({ data: { ...initial, marketing: false } });
    fireEvent.click(screen.getByRole("button", { name: "Unsubscribe from offers" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "You won't get offers or greetings from Glow any more.",
      ),
    );
    expect(fetchMock).toHaveBeenCalledWith(`/api/public/consent/${TOKEN}`, {
      method: "PUT",
      json: { marketing: false },
    });
    expect(screen.queryByRole("button", { name: "Unsubscribe from offers" })).toBeNull();
    expect(checkbox(/Offers and greetings/).checked).toBe(false);
  });

  it("saves only what changed", async () => {
    render(<ConsentForm token={TOKEN} initial={initial} />);
    const save = screen.getByRole("button", { name: "Save my choices" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.click(checkbox(/WhatsApp/));
    expect(save.disabled).toBe(false);
    fetchMock.mockResolvedValueOnce({
      data: {
        ...initial,
        channels: [initial.channels[0], { channel: "whatsapp", accepted: false }],
      },
    });
    fireEvent.click(save);
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Your choices are saved."),
    );
    expect(fetchMock).toHaveBeenCalledWith(`/api/public/consent/${TOKEN}`, {
      method: "PUT",
      json: { whatsapp: false },
    });
    expect(save.disabled).toBe(true);
  });

  it("lists only the channels the business can reach them on", () => {
    render(<ConsentForm token={TOKEN} initial={{ ...initial, channels: [] }} />);
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  });

  it("says when the choice wasn't saved", async () => {
    render(<ConsentForm token={TOKEN} initial={initial} />);
    fetchMock.mockRejectedValueOnce(
      new ApiError(404, {
        code: "NOT_FOUND",
        message: "This link isn't right, or it has expired.",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Unsubscribe from offers" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "This link isn't right, or it has expired.",
      ),
    );
  });
});
