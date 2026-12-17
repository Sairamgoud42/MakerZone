import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { LimitAlert } from "@/modules/tenants";

import { UsageBannerView, limitAlertText } from "./usage-banner-view";

const customers: LimitAlert = {
  metric: "customers",
  level: "warning",
  used: 850,
  soft: 800,
  hard: 1000,
};
const appointments: LimitAlert = {
  metric: "appointments_per_month",
  level: "at_limit",
  used: 500,
  soft: 400,
  hard: 500,
};

describe("limitAlertText", () => {
  it.each<[LimitAlert, string]>([
    [customers, "You've used 850 of your plan's 1,000 customers."],
    [appointments, "You've reached your plan's limit of 500 appointments per month."],
    [
      {
        metric: "storage_bytes",
        level: "warning",
        used: 900 * 1024 ** 2,
        soft: 800 * 1024 ** 2,
        hard: 1024 ** 3,
      },
      "You've used 900 MB of your plan's 1 GB of file storage.",
    ],
    [
      { metric: "customers", level: "warning", used: 900, soft: 800, hard: null },
      "You've used 900, past your plan's warning level of 800 customers.",
    ],
  ])("%o", (alert, text) => {
    expect(limitAlertText(alert)).toBe(text);
  });
});

describe("UsageBannerView", () => {
  it("shows the fullest limit, how many more, and the way to upgrade", () => {
    render(<UsageBannerView alerts={[appointments, customers]} canManage />);
    expect(screen.getByRole("status").textContent).toContain(
      "You've reached your plan's limit of 500 appointments per month. 1 more limit is close or reached.",
    );
    expect(screen.getByRole("link", { name: "Upgrade your plan" }).getAttribute("href")).toBe(
      "/settings/subscription",
    );
  });

  it("lets members who can't change the plan see it", () => {
    render(<UsageBannerView alerts={[customers]} canManage={false} />);
    expect(screen.getByRole("status").textContent).not.toContain("more limit");
    expect(screen.getByRole("link", { name: "See your plan" })).toBeTruthy();
  });

  it("shows nothing when no limit is reached", () => {
    const { container } = render(<UsageBannerView alerts={[]} canManage />);
    expect(container.innerHTML).toBe("");
  });
});
