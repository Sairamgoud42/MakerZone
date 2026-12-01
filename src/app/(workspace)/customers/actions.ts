"use server";

// Customers from the workspace pages (FR-CORE-01). Same guards and services as
// /api/v1/customers; the database functions check again and audit.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { createCustomerSchema, updateCustomerSchema } from "@/modules/customers";
import {
  createCustomer,
  deleteCustomer,
  getCustomer,
  updateCustomer,
} from "@/modules/customers/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const customerId = z.uuid();

export async function createCustomerAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("customers.create", async () => {
    const ctx = await getActionContext();
    const input = createCustomerSchema.parse(values);
    requireAccess(ctx, {
      module: "core",
      permission: "core.customer.create",
      quota: { metric: "customers" },
    });
    return createCustomer(ctx.client, ctx.tenant.id, input);
  });
  if (!result.ok) return result;
  refresh();
  redirect(`/customers/${result.data}?created=1`);
}

export async function updateCustomerAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("customers.update", async () => {
    const ctx = await getActionContext();
    const input = updateCustomerSchema.parse(values);
    requireAccess(ctx, { module: "core", permission: "core.customer.update" });
    // 404 for a customer outside the active business.
    const customer = await getCustomer(ctx.client, ctx.tenant.id, customerId.parse(id));
    await updateCustomer(ctx.client, customer.id, input);
    refresh();
    return undefined;
  });
}

export async function deleteCustomerAction(id: string): Promise<ActionResult> {
  const result = await runAction("customers.delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: "core", permission: "core.customer.delete" });
    const customer = await getCustomer(ctx.client, ctx.tenant.id, customerId.parse(id));
    await deleteCustomer(ctx.client, customer.id);
    return undefined;
  });
  if (!result.ok) return result;
  refresh();
  redirect("/customers?deleted=1");
}
