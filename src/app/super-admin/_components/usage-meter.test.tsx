import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { formatUsage, UsageMeter } from "./usage-meter";

describe("formatUsage", () => {
  it.each([
    [1234, "count", "1,234"],
    [1536, "bytes", "1.5 KB"],
    [5_368_709_120, "bytes", "5 GB"],
    [250000, "inr", "₹2,50,000"],
  ])("%d %s → %s", (value, unit, text) => {
    expect(formatUsage(value, unit)).toBe(text);
  });
});

describe("UsageMeter", () => {
  it("says when the limit is reached, in words", () => {
    render(<UsageMeter used={3} soft={2} hard={3} unit="count" />);
    expect(screen.getByText(/At the limit/)).toBeTruthy();
    expect(screen.getByText("of 3")).toBeTruthy();
  });

  it("warns past the warning level", () => {
    render(<UsageMeter used={2} soft={2} hard={5} unit="count" />);
    expect(screen.getByText("Past the warning level")).toBeTruthy();
  });

  it("shows no meter without a limit", () => {
    const { container } = render(<UsageMeter used={9} soft={null} hard={null} unit="count" />);
    expect(container.querySelector(".rounded-full")).toBeNull();
    expect(screen.queryByText(/limit/)).toBeNull();
  });
});
