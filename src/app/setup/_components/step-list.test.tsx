import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StepList } from "./step-list";

describe("StepList", () => {
  it("folds the steps on phones only, until asked for", () => {
    render(
      <StepList>
        <li>Choose modules</li>
      </StepList>,
    );
    const button = screen.getByRole("button", { name: "Show all steps" });
    const list = screen.getByRole("list");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("aria-controls")).toBe(list.id);
    expect(list.className).toContain("max-md:hidden");

    fireEvent.click(button);
    expect(screen.getByRole("button", { name: "Hide steps" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(list.className).not.toContain("max-md:hidden");
  });
});
