import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Membership } from "@/modules/salon";

import { createMembershipAction, deleteMembershipAction, updateMembershipAction } from "./actions";
import { MembershipManager } from "./membership-manager";

vi.mock("./actions", () => ({
  createMembershipAction: vi.fn(),
  updateMembershipAction: vi.fn(),
  deleteMembershipAction: vi.fn(),
}));

const glow: Membership = {
  id: "m-1",
  name: "Glow club",
  description: null,
  kind: "sessions",
  price: 8000,
  credit: null,
  validityDays: 365,
  taxRateId: "r-18",
  priceIncludesTax: true,
  sacCode: "999721",
  isActive: true,
  services: [{ serviceId: "s-1", sessions: 10 }],
};
const gold: Membership = {
  ...glow,
  id: "m-2",
  name: "Gold",
  kind: "value",
  price: 5000,
  credit: 6000,
  taxRateId: null,
  priceIncludesTax: null,
  sacCode: null,
  services: [],
};

const show = (props: Partial<Parameters<typeof MembershipManager>[0]> = {}) =>
  render(
    <MembershipManager
      memberships={[glow, gold]}
      services={[{ id: "s-1", name: "Facial", price: 1000 }]}
      taxRates={[{ id: "r-18", label: "GST 18%" }]}
      currency="INR"
      canCreate
      canEdit
      canDelete
      {...props}
    />,
  );
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.mocked(createMembershipAction).mockReset().mockResolvedValue({ ok: true, data: undefined });
  vi.mocked(updateMembershipAction).mockReset().mockResolvedValue({ ok: true, data: undefined });
  vi.mocked(deleteMembershipAction).mockReset().mockResolvedValue({ ok: true, data: undefined });
});

describe("MembershipManager", () => {
  it("lists what each gives", () => {
    show();
    const list = within(screen.getByRole("list", { name: "Memberships" }));
    expect(list.getByText("10 × Facial, valid 365 days")).toBeTruthy();
    expect(list.getByText("₹6,000 to spend, valid 365 days")).toBeTruthy();
  });

  it("adds sessions of a service", async () => {
    show({ memberships: [] });
    type("Name", "Ten");
    type("Price", "8000");
    type("Add a service", "s-1");
    type("Facial: how many sessions", "12");
    type("Tax rate", "r-18");
    fireEvent.click(screen.getByRole("button", { name: "Add membership" }));
    await waitFor(() =>
      expect(createMembershipAction).toHaveBeenCalledWith({
        kind: "sessions",
        name: "Ten",
        description: "",
        price: "8000",
        validityDays: "365",
        isActive: true,
        taxRateId: "r-18",
        priceIncludesTax: null,
        sacCode: "",
        services: [{ serviceId: "s-1", sessions: "12" }],
      }),
    );
  });

  it("adds a balance, without tax or services", async () => {
    show({ memberships: [] });
    fireEvent.click(screen.getByRole("radio", { name: "A balance to spend" }));
    expect(screen.queryByLabelText("Tax rate")).toBeNull();
    type("Name", "Gold");
    type("Price", "5000");
    type("Amount to spend", "6000");
    fireEvent.click(screen.getByRole("button", { name: "Add membership" }));
    await waitFor(() =>
      expect(createMembershipAction).toHaveBeenCalledWith({
        kind: "value",
        name: "Gold",
        description: "",
        price: "5000",
        validityDays: "365",
        isActive: true,
        credit: "6000",
      }),
    );
  });

  it("edits one without changing its kind, and says why a change was refused", async () => {
    vi.mocked(updateMembershipAction).mockResolvedValue({
      ok: false,
      error: { code: "CONFLICT", message: "There is already a membership with this name." },
    } as never);
    show();
    fireEvent.click(screen.getByRole("button", { name: "Edit Gold" }));
    expect(screen.queryByRole("radio")).toBeNull();
    type("Name", "Glow club");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("There is already a membership with this name.")).toBeTruthy();
    expect(updateMembershipAction).toHaveBeenCalledWith(
      "m-2",
      expect.not.objectContaining({ kind: expect.anything() }),
    );
  });

  it("shows only the list to people who can't change it", () => {
    show({ canCreate: false, canEdit: false, canDelete: false });
    expect(screen.queryByRole("button")).toBeNull();
  });
});
