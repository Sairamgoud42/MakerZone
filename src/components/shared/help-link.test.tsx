/** Contextual help from a page header (Task 12.3). */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PageHeader } from "./page-header";

describe("PageHeader help", () => {
  it("links to the topic's help in a new tab", () => {
    render(<PageHeader title="Calendar" help="calendar" />);
    const link = screen.getByRole("link", { name: "Help with this page (opens in a new tab)" });
    expect(link.getAttribute("href")).toBe("/help/topics/calendar");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("shows no help link without a topic", () => {
    render(<PageHeader title="Calendar" />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
