import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ChoiceCard } from "./choice-card";

describe("ChoiceCard", () => {
  it("is chosen by clicking anything on it, and named by its text", () => {
    const onChange = vi.fn();
    render(
      <ChoiceCard type="checkbox" checked={false} onChange={onChange}>
        <span>Reports</span>
      </ChoiceCard>,
    );
    expect(screen.getByRole("checkbox", { name: "Reports" })).toBeTruthy();
    fireEvent.click(screen.getByText("Reports"));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("can't be changed when disabled", () => {
    const onChange = vi.fn();
    render(
      <ChoiceCard type="checkbox" checked disabled onChange={onChange}>
        <span>Appointments</span>
      </ChoiceCard>,
    );
    fireEvent.click(screen.getByText("Appointments"));
    expect(onChange).not.toHaveBeenCalled();
  });
});
