/** The sign-in form, plain and as a business's team sign-in (Task 12.5); the action is mocked. */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { loginAction } from "../actions";
import { LoginForm } from "./login-form";

vi.mock("../actions", () => ({ loginAction: vi.fn() }));
const search = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({ useSearchParams: () => search.params }));

beforeEach(() => {
  search.params = new URLSearchParams();
  vi.mocked(loginAction).mockReset().mockResolvedValue({ ok: true, data: undefined });
});

async function signIn() {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "asha@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(loginAction).toHaveBeenCalled());
}

describe("LoginForm", () => {
  it("offers sign-up and the plain password reset", async () => {
    search.params = new URLSearchParams("next=/customers");
    render(<LoginForm />);
    expect(screen.getByRole("link", { name: "Create an account" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Forgot password?" }).getAttribute("href")).toBe(
      "/forgot-password",
    );
    await signIn();
    expect(loginAction).toHaveBeenCalledWith(
      { email: "asha@example.com", password: "correct horse" },
      "/customers",
      undefined,
    );
  });

  it("as a business's team sign-in: no sign-up, and the business carries on", async () => {
    render(<LoginForm business="glow" />);
    expect(screen.queryByRole("link", { name: "Create an account" })).toBeNull();
    expect(screen.getByRole("link", { name: "Forgot password?" }).getAttribute("href")).toBe(
      "/forgot-password?business=glow",
    );
    await signIn();
    expect(vi.mocked(loginAction).mock.calls[0]![2]).toBe("glow");
  });
});
