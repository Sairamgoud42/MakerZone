import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfirmDialog } from "./confirm-dialog";

afterEach(cleanup);

const open = (onConfirm: () => void | Promise<void>) => {
  render(
    <ConfirmDialog
      trigger={<button type="button">Delete group</button>}
      title="Delete the group?"
      description="Its customers stay."
      confirmLabel="Delete"
      onConfirm={onConfirm}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Delete group" }));
};

describe("ConfirmDialog", () => {
  it("does nothing until it is confirmed", async () => {
    const onConfirm = vi.fn();
    open(onConfirm);
    expect(screen.getByRole("alertdialog", { name: "Delete the group?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("stays open, disabled, while it works, then closes", async () => {
    let finish = () => {};
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    open(onConfirm);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const working = await screen.findByRole("button", { name: "Working…" });
    expect((working as HTMLButtonElement).disabled).toBe(true);
    finish();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
