"use server";

// Customer groups from the workspace (Task 11.5). Same guards and services as
// /api/v1/customer-groups; the database functions check again and audit.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { customerGroupSchema, groupMembersSchema } from "@/modules/crm";
import {
  changeGroupMembers,
  createCustomerGroup,
  deleteCustomerGroup,
  renameCustomerGroup,
} from "@/modules/crm/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const groupId = z.uuid();

export async function createGroupAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("customer_groups.create", async () => {
    const ctx = await getActionContext();
    const input = customerGroupSchema.parse(values);
    requireAccess(ctx, { module: "crm", permission: "crm.note.create" });
    return (await createCustomerGroup(ctx.client, ctx.tenant.id, input)).id;
  });
  if (!result.ok) return result;
  refresh();
  redirect(`/customers/groups/${result.data}`);
}

export async function renameGroupAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("customer_groups.rename", async () => {
    const ctx = await getActionContext();
    const input = customerGroupSchema.parse(values);
    requireAccess(ctx, { module: "crm", permission: "crm.note.update" });
    await renameCustomerGroup(ctx.client, ctx.tenant.id, groupId.parse(id), input);
    refresh();
    return undefined;
  });
}

export async function deleteGroupAction(id: string): Promise<ActionResult> {
  const result = await runAction("customer_groups.delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: "crm", permission: "crm.note.delete" });
    await deleteCustomerGroup(ctx.client, ctx.tenant.id, groupId.parse(id));
    return undefined;
  });
  if (!result.ok) return result;
  refresh();
  redirect("/customers/groups");
}

export async function changeGroupMembersAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("customer_groups.members", async () => {
    const ctx = await getActionContext();
    const input = groupMembersSchema.parse(values);
    requireAccess(ctx, { module: "crm", permission: "crm.note.create" });
    await changeGroupMembers(ctx.client, ctx.tenant.id, groupId.parse(id), input);
    refresh();
    return undefined;
  });
}
