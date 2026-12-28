import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Package } from "@/modules/salon";

import { createPackageAction, deletePackageAction, updatePackageAction } from "./actions";
import { PackageManager } from "./package-manager";

vi.mock("./actions", () => ({
  createPackageAction: vi.fn(),
  updatePackageAction: vi.fn(),
  deletePackageAction: vi.fn(),
}));

const glow: Package = {
  id: "p-1",
  name: "Glow",
  description: null,
  price: 2000,
  priceIncludesTax: null,
  isActive: true,
  items: [
    { serviceId: "s-1", qty: 1 },
    { serviceId: "s-2", qty: 2 },
  ],
};

const show = (props: Partial<Parameters<typeof PackageManager>[0]> = {}) =>
  render(
    <PackageManager
      packages={[glow]}
      services={[
        { id: "s-1", name: "Facial", price: 1500 },
        { id: "s-2", name: "Nails", price: 400 },
      ]}
      currency="INR"
      canCreate
      canEdit
      canDelete
      {...props}
    />,
  );

beforeEach(() => {
  vi.mocked(createPackageAction).mockResolvedValue({ ok: true, data: undefined });
  vi.mocked(updatePackageAction).mockResolvedValue({ ok: true, data: undefined });
  vi.mocked(deletePackageAction).mockResolvedValue({ ok: true, data: undefined });
});

describe("PackageManager", () => {
  it("lists what is in a package and what it saves", () => {
    show();
    const list = within(screen.getByRole("list", { name: "Packages" }));
    expect(list.getByText("Facial, 2 × Nails")).toBeTruthy();
    expect(list.getByText("saves ₹300")).toBeTruthy();
  });

  it("adds a package", async () => {
    show({ packages: [] });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Duo" } });
    fireEvent.change(screen.getByLabelText("Price"), { target: { value: "700" } });
    fireEvent.change(screen.getByLabelText("Add a service"), { target: { value: "s-2" } });
    fireEvent.change(screen.getByLabelText("Nails: how many times"), { target: { value: "2" } });
    expect(screen.getByText("Bought separately: ₹800")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add package" }));
    await waitFor(() =>
      expect(createPackageAction).toHaveBeenCalledWith({
        name: "Duo",
        description: "",
        price: "700",
        priceIncludesTax: null,
        isActive: true,
        items: [{ serviceId: "s-2", qty: "2" }],
      }),
    );
  });

  it("edits one, and shows why a change was refused", async () => {
    vi.mocked(updatePackageAction).mockResolvedValue({
      ok: false,
      error: {
        code: "CONFLICT",
        message: "There is already a package with this name.",
        requestId: "r",
      },
    });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Edit Glow" }));
    fireEvent.change(screen.getByLabelText("Tax"), { target: { value: "included" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("There is already a package with this name.")).toBeTruthy();
    expect(vi.mocked(updatePackageAction).mock.calls[0]).toMatchObject([
      "p-1",
      { priceIncludesTax: true, price: "2000" },
    ]);
  });

  it("flags a package whose service was removed", () => {
    show({ services: [{ id: "s-1", name: "Facial", price: 1500 }] });
    expect(screen.getByText(/a service in it was removed/)).toBeTruthy();
  });

  it("only lists them without the permissions", () => {
    show({ canCreate: false, canEdit: false, canDelete: false });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Glow")).toBeTruthy();
  });
});
