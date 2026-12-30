import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CommissionRule } from "@/modules/salon";

import {
  createCommissionRuleAction,
  deleteCommissionRuleAction,
  updateCommissionRuleAction,
} from "./actions";
import { RuleManager } from "./rule-manager";

vi.mock("./actions", () => ({
  createCommissionRuleAction: vi.fn(),
  updateCommissionRuleAction: vi.fn(),
  deleteCommissionRuleAction: vi.fn(),
}));

const rule = (over: Partial<CommissionRule>): CommissionRule => ({
  id: "r-1",
  staffId: null,
  appliesTo: "services",
  categoryId: null,
  serviceId: null,
  rateType: "percent",
  rate: 10,
  ...over,
});
const RULES = [
  rule({}),
  rule({ id: "r-2", appliesTo: "service", serviceId: "s-1", rateType: "amount", rate: 50 }),
  rule({ id: "r-3", staffId: "st-1", rate: 15 }),
];

const show = (props: Partial<Parameters<typeof RuleManager>[0]> = {}) =>
  render(
    <RuleManager
      rules={RULES}
      staff={[
        { id: "st-1", name: "Asha", isActive: true },
        { id: "st-2", name: "Gone", isActive: false },
      ]}
      categories={[{ id: "c-1", name: "Hair" }]}
      services={[{ id: "s-1", name: "Cut" }]}
      currency="INR"
      canManage
      {...props}
    />,
  );

beforeEach(() => {
  vi.clearAllMocks();
  for (const action of [
    createCommissionRuleAction,
    updateCommissionRuleAction,
    deleteCommissionRuleAction,
  ]) {
    vi.mocked(action).mockResolvedValue({ ok: true, data: undefined });
  }
});

describe("RuleManager", () => {
  it("lists people's own rules, then everyone's, the most specific first", () => {
    show();
    expect(screen.getAllByRole("list").map((l) => l.getAttribute("aria-label"))).toEqual([
      "Asha",
      "Everyone",
    ]);
    const everyone = within(screen.getByRole("list", { name: "Everyone" })).getAllByRole(
      "listitem",
    );
    expect(everyone[0].textContent).toContain("Cut₹50 each");
    expect(everyone[1].textContent).toContain("All services10%");
  });

  it("adds a rule for one person and category", async () => {
    show({ rules: [] });
    expect(screen.queryByRole("option", { name: "Gone" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Who"), { target: { value: "st-1" } });
    fireEvent.change(screen.getByLabelText("For"), { target: { value: "category" } });
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "c-1" } });
    fireEvent.change(screen.getByLabelText("Percent"), { target: { value: "12.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    await waitFor(() =>
      expect(createCommissionRuleAction).toHaveBeenCalledWith({
        staffId: "st-1",
        appliesTo: "category",
        categoryId: "c-1",
        serviceId: "",
        rateType: "percent",
        rate: "12.5",
      }),
    );
  });

  it("changes a rate", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Edit Everyone: Cut" }));
    expect(screen.queryByLabelText("Who")).toBeNull();
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "60" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(updateCommissionRuleAction).toHaveBeenCalledWith("r-2", {
        rateType: "amount",
        rate: "60",
      }),
    );
  });

  it("removes a rule once confirmed", async () => {
    show();
    const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    press("Remove Asha: All services");
    const dialog = screen.getByRole("alertdialog", {
      name: 'Remove the rule "Asha: All services"?',
    });
    expect(dialog.textContent).toContain("What was already earned stays.");
    press("Cancel");
    expect(deleteCommissionRuleAction).not.toHaveBeenCalled();
    press("Remove Asha: All services");
    expect(deleteCommissionRuleAction).not.toHaveBeenCalled();
    press("Remove");
    await waitFor(() => expect(deleteCommissionRuleAction).toHaveBeenCalledWith("r-3"));
  });

  it("says why a rule was refused", async () => {
    vi.mocked(createCommissionRuleAction).mockResolvedValue({
      ok: false,
      error: { code: "CONFLICT", message: "There is already a rule for this." },
    } as Awaited<ReturnType<typeof createCommissionRuleAction>>);
    show();
    fireEvent.change(screen.getByLabelText("Percent"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "There is already a rule for this.",
    );
  });

  it("only shows them to those who can't change them", () => {
    show({ canManage: false });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("list", { name: "Asha" })).toBeTruthy();
  });
});
