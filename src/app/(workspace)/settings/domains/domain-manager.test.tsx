/** The domain settings (Task 12.4) in a browser-like DOM; the Server Actions are mocked. */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CustomDomain } from "@/modules/tenants";

import {
  addDomainAction,
  checkDomainAction,
  removeDomainAction,
  setPrimaryDomainAction,
} from "./actions";
import { AddDomainForm, DomainList } from "./domain-manager";

vi.mock("./actions", () => ({
  addDomainAction: vi.fn(),
  checkDomainAction: vi.fn(),
  removeDomainAction: vi.fn(),
  setPrimaryDomainAction: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ID = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";
const FREE = "glow.makerzone.app";

const domain = (overrides: Partial<CustomDomain> = {}): CustomDomain => ({
  id: ID,
  hostname: "book.glow.in",
  status: "pending_verification",
  sslStatus: null,
  isPrimary: false,
  verification: { name: "_makerzone-verify.book.glow.in", value: "mz-verify-abc" },
  dnsRecords: { a: ["198.51.100.1"], cname: "abc.dns.example", apex: "glow.in" },
  providerVerification: [],
  lastError: null,
  failedChecks: 0,
  lastCheckedAt: "2026-12-30T06:00:00Z",
  nextCheckAt: null,
  verifiedAt: null,
  activatedAt: null,
  createdAt: "2026-12-30T05:50:00Z",
  ...overrides,
});

const list = (domains: CustomDomain[], canManage = true) =>
  render(
    <DomainList
      domains={domains}
      freeAddress={FREE}
      canManage={canManage}
      timeZone="Asia/Kolkata"
    />,
  );

beforeEach(() => {
  vi.mocked(addDomainAction).mockReset();
  vi.mocked(checkDomainAction).mockReset();
  vi.mocked(removeDomainAction).mockReset();
  vi.mocked(setPrimaryDomainAction).mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

describe("AddDomainForm", () => {
  it("adds a domain", async () => {
    vi.mocked(addDomainAction).mockResolvedValueOnce({ ok: true, data: { id: ID } });
    render(<AddDomainForm full={false} limit={3} platformDomain="makerzone.app" />);
    const input = screen.getByRole("textbox", { name: "Domain" }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "book.glow.in" } });
    fireEvent.click(screen.getByRole("button", { name: "Add domain" }));
    await waitFor(() => expect(addDomainAction).toHaveBeenCalledWith({ hostname: "book.glow.in" }));
    await waitFor(() => expect(input.value).toBe(""));
    expect(toast.success).toHaveBeenCalled();
  });

  it("shows the server's problem on the field", async () => {
    vi.mocked(addDomainAction).mockResolvedValueOnce({
      ok: false,
      error: {
        code: "VALIDATION_FAILED",
        message: "Another business uses this domain.",
        issues: [{ path: "hostname", message: "Another business uses this domain." }],
        requestId: "r-1",
      },
    });
    render(<AddDomainForm full={false} limit={3} platformDomain="makerzone.app" />);
    fireEvent.change(screen.getByRole("textbox", { name: "Domain" }), {
      target: { value: "book.glow.in" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add domain" }));
    expect(await screen.findByText("Another business uses this domain.")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Domain" }).getAttribute("aria-invalid")).toBe(
      "true",
    );
  });

  it("links to the plans when the limit stops it", async () => {
    vi.mocked(addDomainAction).mockResolvedValueOnce({
      ok: false,
      error: {
        code: "QUOTA_EXCEEDED",
        message: "Your plan allows 1 custom domains. Upgrade to add more.",
        details: { metric: "custom_domains", upgradeUrl: "/settings/subscription" },
        requestId: "r-1",
      },
    });
    render(<AddDomainForm full={false} limit={1} platformDomain="makerzone.app" />);
    fireEvent.change(screen.getByRole("textbox", { name: "Domain" }), {
      target: { value: "book.glow.in" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add domain" }));
    const link = await screen.findByRole("link", { name: "See plans" });
    expect(link.getAttribute("href")).toBe("/settings/subscription");
  });

  it("says when every domain the plan allows is used", () => {
    render(<AddDomainForm full limit={1} platformDomain="makerzone.app" />);
    expect(screen.queryByRole("textbox", { name: "Domain" })).toBeNull();
    expect(screen.getByText(/You have added 1 of 1 domain your plan allows/)).toBeTruthy();
  });
});

describe("DomainList", () => {
  it("has a friendly empty state", () => {
    list([]);
    expect(screen.getByText(`No domains yet. Your site opens at ${FREE}.`)).toBeTruthy();
  });

  it("shows a new domain's DNS records, relative to its zone", () => {
    list([domain({ lastError: "We can't find the TXT record yet." })]);
    expect(screen.getByText("Waiting for the TXT record")).toBeTruthy();
    expect(screen.getByText("We can't find the TXT record yet.")).toBeTruthy();
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((r) => within(r).getAllByRole("cell")[0].textContent)).toEqual([
      "TXT",
      "CNAME",
    ]);
    expect(within(rows[0]).getByText("_makerzone-verify.book")).toBeTruthy();
    expect(within(rows[0]).getByText("mz-verify-abc")).toBeTruthy();
    expect(within(rows[1]).getByText("abc.dns.example")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy TXT value" })).toBeTruthy();
    // Not working yet: it can't be the main address.
    expect(screen.queryByRole("button", { name: /Make main address/ })).toBeNull();
  });

  it("copies a value", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    list([domain()]);
    fireEvent.click(screen.getByRole("button", { name: "Copy TXT value" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("mz-verify-abc"));
  });

  it("checks now", async () => {
    vi.mocked(checkDomainAction).mockResolvedValueOnce({ ok: true, data: undefined });
    list([domain()]);
    fireEvent.click(screen.getByRole("button", { name: /Check now/ }));
    await waitFor(() => expect(checkDomainAction).toHaveBeenCalledWith(ID));
    expect(toast.success).toHaveBeenCalledWith("Checked.");
  });

  it("says when checking again is too soon", async () => {
    vi.mocked(checkDomainAction).mockResolvedValueOnce({
      ok: false,
      error: {
        code: "RATE_LIMITED",
        message: "Checked a moment ago: try again in a minute.",
        requestId: "r",
      },
    });
    list([domain()]);
    fireEvent.click(screen.getByRole("button", { name: /Check now/ }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Checked a moment ago: try again in a minute."),
    );
  });

  it("a working domain can become the main address, and stop being it", async () => {
    vi.mocked(setPrimaryDomainAction).mockResolvedValue({ ok: true, data: undefined });
    const { unmount } = list([domain({ status: "active", sslStatus: "issued" })]);
    expect(screen.getByRole("link", { name: "https://book.glow.in" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Make main address/ }));
    await waitFor(() => expect(setPrimaryDomainAction).toHaveBeenCalledWith({ domainId: ID }));
    unmount();

    list([domain({ status: "active", sslStatus: "issued", isPrimary: true })]);
    expect(screen.getByText("Main address")).toBeTruthy();
    expect(screen.getByText(/Visitors to glow\.makerzone\.app are sent here\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `Use ${FREE} as the main address` }));
    await waitFor(() =>
      expect(setPrimaryDomainAction).toHaveBeenLastCalledWith({ domainId: null }),
    );
  });

  it("removes a domain once confirmed", async () => {
    vi.mocked(removeDomainAction).mockResolvedValueOnce({ ok: true, data: undefined });
    list([domain({ status: "active" })]);
    fireEvent.click(screen.getByRole("button", { name: /Remove/ }));
    const dialog = within(await screen.findByRole("alertdialog", { name: "Remove book.glow.in?" }));
    expect(dialog.getByText(/stops opening at book.glow.in straight away/)).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Remove domain" }));
    await waitFor(() => expect(removeDomainAction).toHaveBeenCalledWith(ID));
    expect(toast.success).toHaveBeenCalledWith("book.glow.in removed.");
  });

  it("only shows the domains to members who can't change them", () => {
    list([domain({ status: "active" })], false);
    expect(screen.queryByRole("button", { name: /Check now/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
  });

  it("a domain being removed has no actions", () => {
    list([domain({ status: "removing" })]);
    expect(screen.getByText("Being removed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Check now/ })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
