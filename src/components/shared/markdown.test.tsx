/** Help centre Markdown as elements (Task 12.3): never raw HTML. */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Markdown } from "./markdown";

describe("Markdown", () => {
  it("renders headings, lists, emphasis and code", () => {
    const { container } = render(
      <Markdown
        source={[
          "# Set up",
          "",
          "Open **Settings** and *then* `Users`.",
          "",
          "3. Third",
          "4. Fourth",
          "",
          "- One",
          "- Two",
        ].join("\n")}
      />,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Set up" })).toBeTruthy();
    expect(container.querySelector("strong")?.textContent).toBe("Settings");
    expect(container.querySelector("em")?.textContent).toBe("then");
    expect(container.querySelector("code")?.textContent).toBe("Users");
    expect(container.querySelector("ol")?.getAttribute("start")).toBe("3");
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Third",
      "Fourth",
      "One",
      "Two",
    ]);
  });

  it("opens other sites in a new tab and keeps help links in place", () => {
    render(
      <Markdown source="See [booking](/help/articles/online-booking) or [Razorpay](https://razorpay.com)." />,
    );
    const internal = screen.getByRole("link", { name: "booking" });
    expect(internal.getAttribute("href")).toBe("/help/articles/online-booking");
    expect(internal.hasAttribute("target")).toBe(false);
    const external = screen.getByRole("link", { name: "Razorpay" });
    expect(external.getAttribute("target")).toBe("_blank");
    expect(external.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("shows HTML as text and drops unsafe links", () => {
    const { container } = render(
      <Markdown source={'<img src=x onerror="alert(1)"> [click](javascript:alert(1))'} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(screen.queryByRole("link")).toBeNull();
  });
});
