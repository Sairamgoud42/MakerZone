/**
 * The prompt to accept the current Terms and Privacy Policy (Task 12.8) in a
 * browser-like DOM; the Server Action is mocked.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { LegalStatus } from "@/modules/privacy";

import { acceptLegalDocumentsAction } from "./legal-actions";
import { LegalBannerView } from "./legal-banner-view";

vi.mock("./legal-actions", () => ({ acceptLegalDocumentsAction: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const accept = vi.mocked(acceptLegalDocumentsAction);

const status = (accepted: string | null, terms: string | null = "2026-12-31"): LegalStatus => ({
  documents: [
    {
      kind: "privacy",
      title: "Privacy Policy",
      version: "2027-03-01",
      acceptedVersion: accepted,
      acceptedAt: null,
    },
    {
      kind: "terms",
      title: "Terms of Service",
      version: "2026-12-31",
      acceptedVersion: terms,
      acceptedAt: null,
    },
  ],
  needsAcceptance: true,
});

beforeEach(() => {
  accept.mockReset();
});

describe("LegalBannerView", () => {
  it("accepts the versions shown, then goes away", async () => {
    render(<LegalBannerView status={status("2026-12-31")} />);
    const banner = screen.getByTestId("legal-banner");
    expect(banner.textContent).toContain("We've updated our Terms of Service and Privacy Policy");
    expect(screen.getByRole("link", { name: "Privacy Policy" }).getAttribute("href")).toBe(
      "/legal/privacy",
    );
    accept.mockResolvedValueOnce({ ok: true, data: undefined });
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(screen.queryByTestId("legal-banner")).toBeNull());
    expect(accept).toHaveBeenCalledWith({ terms: "2026-12-31", privacy: "2027-03-01" });
  });

  it("asks someone who never accepted, and shows a refusal", async () => {
    render(<LegalBannerView status={status(null, null)} />);
    expect(screen.getByTestId("legal-banner").textContent).toContain(
      "Please review MakerZone's Terms of Service and Privacy Policy, and accept them.",
    );
    accept.mockResolvedValueOnce({
      ok: false,
      error: { code: "CONFLICT", message: "These aren't the current versions.", requestId: "r" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("These aren't the current versions."),
    );
    expect(screen.getByTestId("legal-banner")).toBeTruthy();
  });
});
