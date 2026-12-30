/** Deleting a custom role asks first; the server action is mocked. */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { deleteRoleAction } from "./actions";
import { DeleteRole } from "./delete-role";

vi.mock("./actions", () => ({ deleteRoleAction: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const role = { id: "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a09", name: "Front desk" };

async function ask() {
  render(<DeleteRole role={role} />);
  fireEvent.click(screen.getByRole("button", { name: /^Delete\s*Front desk$/ }));
  return within(await screen.findByRole("alertdialog", { name: "Delete the role “Front desk”?" }));
}

beforeEach(() => {
  vi.mocked(deleteRoleAction).mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

describe("DeleteRole", () => {
  it("keeps the role when cancelled", async () => {
    const dialog = await ask();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(deleteRoleAction).not.toHaveBeenCalled();
  });

  it("deletes the role once confirmed", async () => {
    vi.mocked(deleteRoleAction).mockResolvedValueOnce({ ok: true, data: undefined });
    const dialog = await ask();
    fireEvent.click(dialog.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Role deleted."));
    expect(deleteRoleAction).toHaveBeenCalledWith(role.id);
  });

  it("says why a role couldn't be deleted", async () => {
    vi.mocked(deleteRoleAction).mockResolvedValueOnce({
      ok: false,
      error: { code: "CONFLICT", message: "Someone holds this role.", requestId: "r" },
    });
    const dialog = await ask();
    fireEvent.click(dialog.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Someone holds this role."));
  });
});
