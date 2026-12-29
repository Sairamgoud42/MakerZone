import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { FilterTabs } from "./filter-tabs";
import { Pagination } from "./pagination";

describe("FilterTabs", () => {
  it("links to each choice and marks the current one", () => {
    render(
      <FilterTabs
        label="Filter by status"
        items={[
          { href: "/invoices", label: "All", current: false },
          { href: "/invoices?status=paid", label: "Paid", current: true },
        ]}
      />,
    );
    const nav = within(screen.getByRole("navigation", { name: "Filter by status" }));
    expect(nav.getByRole("link", { name: "All" }).getAttribute("aria-current")).toBeNull();
    const paid = nav.getByRole("link", { name: "Paid" });
    expect(paid.getAttribute("aria-current")).toBe("page");
    expect(paid.getAttribute("href")).toBe("/invoices?status=paid");
  });
});

describe("Pagination", () => {
  const href = (page: number) => `/invoices?page=${page}`;

  it("goes both ways from a middle page, in the list's own words", () => {
    render(
      <Pagination
        page={2}
        pages={3}
        href={href}
        previousLabel="Newer"
        nextLabel="Older"
        total="52 invoices"
      />,
    );
    expect(screen.getByRole("link", { name: "Newer" }).getAttribute("href")).toBe(
      "/invoices?page=1",
    );
    expect(screen.getByRole("link", { name: "Older" }).getAttribute("href")).toBe(
      "/invoices?page=3",
    );
    screen.getByText("Page 2 of 3 · 52 invoices");
  });

  it("has no link past either end, and nothing for a single page", () => {
    const { rerender } = render(<Pagination page={1} pages={2} href={href} />);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    screen.getByRole("link", { name: "Next" });
    rerender(<Pagination page={1} pages={1} href={href} />);
    expect(screen.queryByRole("navigation")).toBeNull();
  });
});
