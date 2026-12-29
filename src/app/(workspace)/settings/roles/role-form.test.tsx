/**
 * The role editor (Task 11.8) in a browser-like DOM; the server actions are
 * mocked.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createRoleAction, updateRoleAction } from "./actions";
import { RoleForm } from "./role-form";

vi.mock("./actions", () => ({ createRoleAction: vi.fn(), updateRoleAction: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const create = vi.mocked(createRoleAction);
const update = vi.mocked(updateRoleAction);
const catalogue = [
  "core.customer.view",
  "core.customer.create",
  "core.customer.manage",
  "core.staff.view",
  "core.staff.update",
];
const held = ["core.customer.view", "core.customer.create", "core.staff.view", "core.staff.update"];
const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;

beforeEach(() => {
  create.mockReset();
  update.mockReset();
});

describe("RoleForm", () => {
  it("adds a role from the permissions chosen", async () => {
    render(
      <RoleForm
        initial={{ name: "", description: null, permissions: [] }}
        catalogue={catalogue}
        held={held}
      />,
    );
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Front desk" } });
    fireEvent.click(box("Customer: View"));
    fireEvent.click(box("Staff: View"));
    expect(box("Customer: Manage").disabled).toBe(true);
    fireEvent.click(box("Staff: only their own"));
    expect(screen.getByText(/2 chosen/)).toBeTruthy();
    create.mockResolvedValueOnce({ ok: true, data: undefined });
    fireEvent.click(screen.getByRole("button", { name: "Add role" }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create).toHaveBeenCalledWith({
      name: "Front desk",
      description: null,
      permissions: [
        { key: "core.customer.view", scope: "all" },
        { key: "core.staff.view", scope: "own" },
      ],
    });
  });

  it("chooses all a module offers that the member holds, or clears it", () => {
    render(
      <RoleForm
        initial={{ name: "", description: null, permissions: [] }}
        catalogue={catalogue}
        held={held}
      />,
    );
    const core = screen.getByRole("group", { name: "Shared Business Core" });
    fireEvent.click(within(core).getByRole("button", { name: /Choose all/ }));
    expect(screen.getByText(/4 chosen/)).toBeTruthy();
    expect(box("Customer: Manage").checked).toBe(false);
    fireEvent.click(within(core).getByRole("button", { name: /Clear/ }));
    expect(screen.getByText(/0 chosen/)).toBeTruthy();
  });

  it("keeps a permission the member doesn't hold, which can only be taken away", async () => {
    render(
      <RoleForm
        roleId="r-1"
        initial={{
          name: "Desk",
          description: "Greets",
          permissions: [
            { key: "core.customer.view", scope: "all" },
            { key: "core.customer.manage", scope: "all" },
          ],
        }}
        catalogue={catalogue}
        held={held}
      />,
    );
    expect(box("Customer: Manage").checked).toBe(true);
    expect(box("Customer: Manage").disabled).toBe(false);
    update.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "VALIDATION_FAILED",
        message: "Another role is already called that.",
        requestId: "req-1",
        issues: [{ path: "name", message: "Another role is already called that." }],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Another role is already called that.")).toBeTruthy();
    expect(update).toHaveBeenCalledWith("r-1", {
      name: "Desk",
      description: "Greets",
      permissions: [
        { key: "core.customer.view", scope: "all" },
        { key: "core.customer.manage", scope: "all" },
      ],
    });
    fireEvent.click(box("Customer: Manage"));
    expect(box("Customer: Manage").disabled).toBe(true);
  });

  it("shows a problem that isn't about one field", async () => {
    render(
      <RoleForm
        initial={{
          name: "Desk",
          description: null,
          permissions: [{ key: "core.customer.view", scope: "all" }],
        }}
        catalogue={catalogue}
        held={held}
      />,
    );
    create.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "CONFLICT",
        message: "A business can have up to 30 custom roles.",
        requestId: "req-2",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add role" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "A business can have up to 30 custom roles.",
    );
  });
});
