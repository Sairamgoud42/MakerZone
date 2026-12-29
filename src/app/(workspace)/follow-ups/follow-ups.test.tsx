import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { FollowUp } from "@/modules/crm";

import { CustomerFollowUps } from "../customers/[id]/customer-follow-ups";
import {
  changeGroupMembersAction,
  createGroupAction,
  deleteGroupAction,
} from "../customers/groups/actions";
import { CustomerGroups, DeleteGroup, GroupNameForm } from "../customers/groups/group-controls";
import { createFollowUpAction, updateFollowUpAction } from "./actions";
import { FollowUpList } from "./follow-up-list";

vi.mock("./actions", () => ({ createFollowUpAction: vi.fn(), updateFollowUpAction: vi.fn() }));
vi.mock("../customers/groups/actions", () => ({
  changeGroupMembersAction: vi.fn(),
  createGroupAction: vi.fn(),
  deleteGroupAction: vi.fn(),
  renameGroupAction: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ok = { ok: true, data: undefined } as const;
const refused = (path: string, message: string) => ({
  ok: false as const,
  error: { code: "CONFLICT" as const, message, issues: [{ path, message }], requestId: "r" },
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const action of [
    createFollowUpAction,
    updateFollowUpAction,
    changeGroupMembersAction,
    createGroupAction,
    deleteGroupAction,
  ]) {
    vi.mocked(action).mockResolvedValue(ok);
  }
});

const followUp: FollowUp = {
  id: "f-1",
  customerId: "c-1",
  customerName: "Priya",
  customerPhone: null,
  assignedTo: "m-1",
  assigneeName: "Sana",
  dueAt: "2027-01-04T04:30:00.000Z",
  note: "Call her",
  status: "open",
  closedAt: null,
  mayChange: true,
};
const shared = {
  assignees: [
    { id: "m-1", name: "Sana" },
    { id: "m-2", name: "Ravi" },
  ],
  me: "m-1",
  timeZone: "Asia/Kolkata",
  now: "2027-01-03T00:00:00.000Z",
  active: true,
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("FollowUpList", () => {
  it("finishes one, and says what is overdue", async () => {
    const { rerender } = render(<FollowUpList followUps={[followUp]} {...shared} />);
    expect(screen.queryByText(/Overdue/)).toBeNull();
    expect(screen.getByRole("link", { name: "Priya" }).getAttribute("href")).toBe("/customers/c-1");
    press("Done: Call her");
    await waitFor(() =>
      expect(updateFollowUpAction).toHaveBeenCalledWith("f-1", { status: "done" }),
    );
    rerender(<FollowUpList followUps={[followUp]} {...shared} now="2027-01-05T00:00:00.000Z" />);
    expect(screen.getByText(/Overdue/)).toBeTruthy();
  });

  it("offers nothing for one the caller may not change", () => {
    render(<FollowUpList followUps={[{ ...followUp, mayChange: false }]} {...shared} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens a finished one again", async () => {
    const done = { ...followUp, status: "done" as const, closedAt: followUp.dueAt };
    render(<FollowUpList followUps={[done]} {...shared} />);
    expect(screen.queryByRole("button", { name: "Edit: Call her" })).toBeNull();
    press("Open again: Call her");
    await waitFor(() =>
      expect(updateFollowUpAction).toHaveBeenCalledWith("f-1", { status: "open" }),
    );
  });

  it("edits in the business's time, and keeps someone who left unless changed", async () => {
    const left = { ...followUp, assignedTo: "m-9", assigneeName: "Old hand" };
    render(<FollowUpList followUps={[left]} {...shared} />);
    press("Edit: Call her");
    expect((screen.getByLabelText("Time") as HTMLInputElement).value).toBe("10:00");
    expect(screen.getByRole("option", { name: "Old hand" })).toBeTruthy();
    type("Time", "11:30");
    press("Save");
    await waitFor(() =>
      expect(updateFollowUpAction).toHaveBeenCalledWith("f-1", {
        note: "Call her",
        dueAt: "2027-01-04T06:00:00.000Z",
      }),
    );
  });
});

describe("CustomerFollowUps", () => {
  const card = { customerId: "c-1", followUps: [], total: 0, canAdd: true, ...shared };

  it("adds one for the caller, or someone else", async () => {
    vi.mocked(createFollowUpAction).mockResolvedValueOnce(refused("note", "Say what to do."));
    render(<CustomerFollowUps {...card} />);
    press("Add follow-up");
    press("Add follow-up");
    expect(await screen.findByText("Say what to do.")).toBeTruthy();
    expect(createFollowUpAction).toHaveBeenCalledWith({
      customerId: "c-1",
      note: "",
      dueAt: "",
      assignedTo: "m-1",
    });
    type("What to do", "Call");
    type("Date", "2027-01-04");
    type("Who", "m-2");
    press("Add follow-up");
    await waitFor(() =>
      expect(createFollowUpAction).toHaveBeenLastCalledWith({
        customerId: "c-1",
        note: "Call",
        dueAt: "2027-01-04T04:30:00.000Z",
        assignedTo: "m-2",
      }),
    );
    await waitFor(() => expect(screen.queryByLabelText("What to do")).toBeNull());
  });

  it("doesn't offer it to those who can't", () => {
    render(<CustomerFollowUps {...card} canAdd={false} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("groups", () => {
  const brides = { id: "g-1", name: "Brides" };

  it("shows why a name is refused", async () => {
    vi.mocked(createGroupAction).mockResolvedValue(refused("name", "Already used."));
    render(<GroupNameForm />);
    type("New group", "Brides");
    press("Add group");
    expect((await screen.findByRole("alert")).textContent).toBe("Already used.");
  });

  it("deletes only once confirmed", async () => {
    render(<DeleteGroup group={brides} />);
    press("Delete group");
    screen.getByRole("alertdialog", { name: "Delete the group “Brides”?" });
    press("Cancel");
    expect(deleteGroupAction).not.toHaveBeenCalled();
    press("Delete group");
    expect(deleteGroupAction).not.toHaveBeenCalled();
    press("Delete");
    await waitFor(() => expect(deleteGroupAction).toHaveBeenCalledWith("g-1"));
  });

  it("puts a customer in a group and takes them out", async () => {
    render(
      <CustomerGroups
        customerId="c-1"
        groups={[brides]}
        all={[brides, { id: "g-2", name: "Monthly" }]}
        canChange
      />,
    );
    expect(screen.queryByRole("option", { name: "Brides" })).toBeNull();
    type("Add to a group", "g-2");
    await waitFor(() =>
      expect(changeGroupMembersAction).toHaveBeenCalledWith("g-2", { add: ["c-1"] }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Take out of Brides")).toHaveProperty("disabled", false),
    );
    press("Take out of Brides");
    await waitFor(() =>
      expect(changeGroupMembersAction).toHaveBeenCalledWith("g-1", { remove: ["c-1"] }),
    );
  });
});
