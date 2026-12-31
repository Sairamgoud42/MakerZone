import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { BusinessMark } from "./business-mark";

describe("BusinessMark", () => {
  it("shows the logo through /api/branding when there is one (Task 12.5)", () => {
    render(
      <BusinessMark business={{ slug: "glow", displayName: "Glow", logoVersion: "abc123" }} />,
    );
    const logo = screen.getByTestId("business-logo");
    expect(logo.getAttribute("src")).toBe("/api/branding/glow/logo?v=abc123");
    expect(logo.getAttribute("alt")).toBe("");
  });

  it("shows the first letter without one", () => {
    const { container } = render(
      <BusinessMark business={{ slug: "glow", displayName: " ébène", logoVersion: null }} large />,
    );
    expect(screen.queryByTestId("business-logo")).toBeNull();
    expect(container.textContent).toBe("É");
  });
});
