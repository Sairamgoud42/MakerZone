import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GlobalSearch } from "./global-search";
import { MobileNav } from "./mobile-nav";
import type { NavGroup } from "./nav";
import { NotificationPopover } from "./notification-popover";
import { Sidebar } from "./sidebar";
import { SidebarNav } from "./sidebar-nav";
import { UserMenu } from "./user-menu";

const router = vi.hoisted(() => ({ path: "/invoices/new", push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => router.path,
  useRouter: () => ({ push: router.push }),
}));

const GROUPS: NavGroup[] = [
  { key: "home", title: null, links: [{ label: "Dashboard", href: "/dashboard" }] },
  {
    key: "core",
    title: "Business",
    links: [
      { label: "New bill", href: "/invoices/new" },
      { label: "Invoices", href: "/invoices" },
      { label: "Customers", href: "/customers" },
    ],
  },
];
const PAGES = GROUPS.flatMap((group) => group.links);

const withQueries = (ui: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

const fetchMock = vi.fn<typeof fetch>();
const answer = (body: unknown, status = 200) => Promise.resolve(Response.json(body, { status }));

beforeEach(() => {
  router.push.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
  delete document.documentElement.dataset.sidebar;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SidebarNav", () => {
  it("marks only the page being viewed", () => {
    render(<SidebarNav label="Workspace" groups={GROUPS} />);
    const nav = screen.getByRole("navigation", { name: "Workspace" });
    const current = within(nav)
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page");
    expect(current.map((link) => link.textContent)).toEqual(["New bill"]);
  });
});

describe("Sidebar", () => {
  it("folds, remembers it, and unfolds", () => {
    render(<Sidebar>links</Sidebar>);
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(document.documentElement.dataset.sidebar).toBe("collapsed");
    expect(localStorage.getItem("mz-sidebar")).toBe("collapsed");

    const expand = screen.getByRole("button", { name: "Expand sidebar" });
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(expand);
    expect(document.documentElement.dataset.sidebar).toBeUndefined();
  });

  it("starts folded when it was left folded", () => {
    localStorage.setItem("mz-sidebar", "collapsed");
    render(<Sidebar>links</Sidebar>);
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeTruthy();
  });
});

describe("MobileNav", () => {
  it("opens as a dialog and closes on Escape and on going somewhere", async () => {
    render(
      <MobileNav label="Workspace" groups={GROUPS}>
        Switcher
      </MobileNav>,
    );
    const menu = screen.getByRole("button", { name: "Open menu" });
    fireEvent.click(menu);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Menu" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(menu);
    expect(screen.getByText("Switcher")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Customers" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("UserMenu", () => {
  it("signs out here, or everywhere", async () => {
    const signOut = vi.fn(async () => {});
    const signOutEverywhere = vi.fn(async () => {});
    render(
      <UserMenu
        email="asha@example.com"
        links={[{ label: "Security", href: "/settings/security" }]}
        signOut={signOut}
        signOutEverywhere={signOutEverywhere}
      />,
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "Account menu" }), { key: "Enter" });
    expect(screen.getByTestId("signed-in-as").textContent).toBe("asha@example.com");
    expect(screen.getByRole("menuitem", { name: "Security" }).getAttribute("href")).toBe(
      "/settings/security",
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(signOutEverywhere).not.toHaveBeenCalled();
  });
});

describe("NotificationPopover", () => {
  const item = {
    id: "n-1",
    tenantId: "t-1",
    title: "Payment received",
    body: "₹500 from Asha",
    link: "/payments",
    readAt: null,
    createdAt: "2026-12-29T10:00:00Z",
  };

  it("counts the unread, lists them and marks all as read", async () => {
    fetchMock.mockImplementation((_, init) =>
      init?.method === "PATCH" ? answer({ updated: 1 }) : answer({ data: [item], unread: 1 }),
    );
    withQueries(<NotificationPopover userKey="u-1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    expect(screen.getByRole("link", { name: /Payment received/ }).getAttribute("href")).toBe(
      "/payments",
    );
    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
    await waitFor(() => {
      const patch = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
      expect(patch?.[1]?.body).toBe(JSON.stringify({ all: true }));
    });
  });

  it("says so when there are none, and when they can't be loaded", async () => {
    fetchMock.mockImplementation(() => answer({ data: [], unread: 0 }));
    withQueries(<NotificationPopover userKey="u-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    expect(await screen.findByText("No notifications yet.")).toBeTruthy();
    cleanup();

    fetchMock.mockImplementation(() => answer({}, 500));
    withQueries(<NotificationPopover userKey="u-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    expect((await screen.findByRole("alert")).textContent).toContain("couldn't be loaded");
  });
});

describe("GlobalSearch", () => {
  const customers = {
    items: [{ id: "c-1", fullName: "Asha Rao", phone: null, email: "asha@example.com" }],
    total: 1,
    page: 1,
    pageSize: 6,
  };
  const type = (value: string) =>
    fireEvent.change(screen.getByRole("combobox"), { target: { value } });

  it("opens with Ctrl+K and goes to a page with the keyboard", () => {
    withQueries(<GlobalSearch tenantId="t-1" pages={PAGES} canSearchCustomers={false} />);
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    type("bill");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(router.push).toHaveBeenCalledWith("/invoices/new");
  });

  it("finds customers of the active business", async () => {
    fetchMock.mockImplementation(() => answer(customers));
    withQueries(<GlobalSearch tenantId="t-1" pages={PAGES} canSearchCustomers />);
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    type("asha");
    fireEvent.click(await screen.findByRole("option", { name: /Asha Rao/ }));
    expect(router.push).toHaveBeenCalledWith("/customers/c-1");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/v1/customers?q=asha&pageSize=6");
    expect(new Headers(init?.headers).get("x-tenant-id")).toBe("t-1");
  });

  it("never asks for customers without the permission", async () => {
    withQueries(<GlobalSearch tenantId="t-1" pages={PAGES} canSearchCustomers={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    type("asha");
    expect(await screen.findByText("Nothing matches.")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
