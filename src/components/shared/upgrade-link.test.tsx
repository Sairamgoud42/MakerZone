import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/query";

import { UpgradeLink, UpgradeYourPlan, upgradeUrlOf } from "./upgrade-link";

const quota = (details: Record<string, unknown>) =>
  new ApiError(402, { code: "QUOTA_EXCEEDED", message: "Your plan allows 3 users.", details });

describe("upgradeUrlOf", () => {
  it("is the plan page for a plan limit the member may upgrade", () => {
    expect(upgradeUrlOf(quota({ upgradeUrl: "/settings/subscription" }))).toBe(
      "/settings/subscription",
    );
    // A Server Action error has the same shape.
    expect(
      upgradeUrlOf({
        code: "QUOTA_EXCEEDED",
        message: "…",
        details: { upgradeUrl: "/settings/subscription" },
        requestId: "r",
      }),
    ).toBe("/settings/subscription");
  });

  it("is nothing otherwise", () => {
    expect(upgradeUrlOf(quota({ metric: "users" }))).toBeNull();
    expect(upgradeUrlOf(quota({ upgradeUrl: "https://elsewhere.example" }))).toBeNull();
    expect(
      upgradeUrlOf(
        new ApiError(409, {
          code: "CONFLICT",
          message: "x",
          details: { upgradeUrl: "/settings/subscription" },
        }),
      ),
    ).toBeNull();
    expect(upgradeUrlOf(new Error("boom"))).toBeNull();
    expect(upgradeUrlOf(null)).toBeNull();
  });
});

describe("UpgradeLink", () => {
  it("links to the plan after a plan limit", () => {
    render(<UpgradeLink error={quota({ upgradeUrl: "/settings/subscription" })} />);
    expect(screen.getByRole("link", { name: "See plans" }).getAttribute("href")).toBe(
      "/settings/subscription",
    );
  });

  it("shows nothing for other errors", () => {
    const { container } = render(<UpgradeLink error={new Error("boom")} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("UpgradeYourPlan", () => {
  it("links members who can see the plan, and tells the others who to ask", () => {
    const { rerender } = render(<UpgradeYourPlan canSeePlan />);
    expect(screen.getByRole("link", { name: "Upgrade your plan" }).getAttribute("href")).toBe(
      "/settings/subscription",
    );
    rerender(<UpgradeYourPlan canSeePlan={false} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Ask the business owner to upgrade the plan")).toBeTruthy();
  });
});
