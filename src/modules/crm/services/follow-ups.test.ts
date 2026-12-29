import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { createFollowUpSchema, updateFollowUpSchema } from "../follow-ups";
import { customerGroupSchema, groupMembersSchema } from "../groups";
import { createFollowUp, listFollowUps, updateFollowUp } from "./follow-ups";
import { createCustomerGroup } from "./groups";

const client = (reply: { data?: unknown; error?: unknown }) => {
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    void fn;
    void args;
    return { data: reply.data ?? null, error: reply.error ?? null };
  });
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

const A = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a01";
const B = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";
const dueAt = "2027-01-04T04:30:00.000Z";

describe("schemas", () => {
  it("tidies a group's name", () => {
    expect(customerGroupSchema.parse({ name: "  Brides   2027 " })).toEqual({
      name: "Brides 2027",
    });
    expect(customerGroupSchema.safeParse({ name: "  " }).success).toBe(false);
    expect(customerGroupSchema.safeParse({ name: "x".repeat(61) }).success).toBe(false);
  });

  it("changes 1 to 500 members, none both ways", () => {
    expect(groupMembersSchema.parse({ add: [A] })).toEqual({ add: [A], remove: [] });
    expect(groupMembersSchema.safeParse({}).success).toBe(false);
    expect(groupMembersSchema.safeParse({ add: [A], remove: [A] }).success).toBe(false);
    expect(groupMembersSchema.safeParse({ add: Array(501).fill(A) }).success).toBe(false);
  });

  it("needs what to do and when", () => {
    expect(createFollowUpSchema.safeParse({ customerId: A, note: "Call", dueAt }).success).toBe(
      true,
    );
    const bad = createFollowUpSchema.safeParse({ customerId: A, note: " ", dueAt: "" });
    expect(bad.error?.issues.map((i) => i.message)).toEqual([
      "Say what to do.",
      "Choose a date and time.",
    ]);
    expect(updateFollowUpSchema.safeParse({}).success).toBe(false);
    expect(updateFollowUpSchema.safeParse({ status: "late" }).success).toBe(false);
  });
});

describe("follow-ups", () => {
  it("lists a page of them", async () => {
    const { client: c, rpc } = client({
      data: {
        total: 26,
        overdue: 1,
        items: [
          {
            id: "f-1",
            customer_id: "c-1",
            customer_name: "Priya",
            customer_phone: null,
            assigned_to: "m-1",
            assignee_name: "Sana",
            due_at: dueAt,
            note: "Call",
            status: "done",
            closed_at: dueAt,
            may_change: true,
          },
        ],
      },
    });
    const page = await listFollowUps(c, "t-1", { state: "closed", assignedTo: A, page: 2 });
    expect(rpc).toHaveBeenCalledWith("list_follow_ups", {
      p_tenant_id: "t-1",
      p_open: false,
      p_customer_id: undefined,
      p_assigned_to: A,
      p_limit: 25,
      p_offset: 25,
    });
    expect(page).toMatchObject({
      total: 26,
      overdue: 1,
      page: 2,
      items: [{ customerName: "Priya", assigneeName: "Sana", mayChange: true, closedAt: dueAt }],
    });
  });

  it("sends only what is given", async () => {
    const { client: c, rpc } = client({ data: "f-1" });
    await expect(createFollowUp(c, "t-1", { customerId: A, note: "Call", dueAt })).resolves.toBe(
      "f-1",
    );
    expect(rpc).toHaveBeenLastCalledWith("create_follow_up", {
      p_tenant_id: "t-1",
      p_customer_id: A,
      p_data: { note: "Call", due_at: dueAt },
    });
    await updateFollowUp(c, "t-1", "f-1", { status: "done" });
    expect(rpc).toHaveBeenLastCalledWith("update_follow_up", {
      p_tenant_id: "t-1",
      p_follow_up_id: "f-1",
      p_changes: { status: "done" },
    });
  });

  it("puts a refused field's message on that field", async () => {
    const { client: c } = client({
      error: { code: "22023", message: "due_at: choose a date and time within 5 years" },
    });
    const message = "Choose a date and time within 5 years.";
    await expect(updateFollowUp(c, "t-1", "f-1", { dueAt })).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      message,
      details: { issues: [{ path: "dueAt", message }] },
    });
    const closed = client({
      error: { code: "22023", message: "open the follow-up again to change it" },
    });
    await expect(updateFollowUp(closed.client, "t-1", "f-1", { note: "x" })).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      message: "Open the follow-up again to change it.",
    });
  });
});

describe("createCustomerGroup", () => {
  it("says when the name is in use", async () => {
    const { client: c } = client({
      error: {
        code: "23505",
        message: 'duplicate key value violates unique constraint "customer_groups_name_key"',
      },
    });
    await expect(createCustomerGroup(c, B, { name: "Brides" })).rejects.toMatchObject({
      code: "CONFLICT",
      details: { issues: [{ path: "name", message: "There's already a group with that name." }] },
    });
  });
});
