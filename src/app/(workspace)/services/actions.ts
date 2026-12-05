"use server";

// The services catalogue from the workspace pages (FR-CORE-03). Same guards
// and services as /api/v1/services and /api/v1/service-categories; the
// database functions check permission and branch scope again and audit.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { runAction, type ActionResult } from "@/lib/http";
import { serviceStaffSchema } from "@/modules/appointments";
import { setServiceStaff } from "@/modules/appointments/server";
import {
  categoryNameSchema,
  createServiceSchema,
  serviceBranchesSchema,
  updateServiceSchema,
} from "@/modules/core";
import {
  createService,
  createServiceCategory,
  deleteService,
  deleteServiceCategory,
  getService,
  listServiceCategories,
  updateService,
  updateServiceCategory,
} from "@/modules/core/server";
import { getActionContext, requireAccess, type RequestContext } from "@/modules/tenants/server";

const uuid = z.uuid();

async function categoryOf(ctx: RequestContext, id: string) {
  const category = (await listServiceCategories(ctx.client, ctx.tenant.id)).find(
    (c) => c.id === uuid.parse(id),
  );
  if (!category) throw new AppError("NOT_FOUND", { message: "Category not found." });
  return category;
}

// ── Services ───────────────────────────────────────────────────────────────

export async function createServiceAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("services.create", async () => {
    const ctx = await getActionContext();
    const input = createServiceSchema.parse(values);
    requireAccess(ctx, { module: "core", permission: "core.service.create" });
    return createService(ctx.client, ctx.tenant.id, input);
  });
  if (!result.ok) return result;
  refresh();
  redirect(`/services/${result.data}?created=1`);
}

export async function updateServiceAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("services.update", async () => {
    const ctx = await getActionContext();
    const input = updateServiceSchema.parse(values);
    requireAccess(ctx, { module: "core", permission: "core.service.update" });
    const service = await getService(ctx.client, ctx.tenant.id, uuid.parse(id));
    await updateService(ctx.client, service.id, input);
    refresh();
    return undefined;
  });
}

/** Availability and price at the caller's own branches (branch managers too). */
export async function updateServiceBranchesAction(
  id: string,
  values: unknown,
): Promise<ActionResult> {
  return runAction("services.branches", async () => {
    const ctx = await getActionContext();
    const branches = serviceBranchesSchema.parse(values);
    requireAccess(ctx, { module: "core", permission: "core.service.update" });
    const service = await getService(ctx.client, ctx.tenant.id, uuid.parse(id));
    await updateService(ctx.client, service.id, { branches });
    refresh();
    return undefined;
  });
}

export async function deleteServiceAction(id: string): Promise<ActionResult> {
  const result = await runAction("services.delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: "core", permission: "core.service.delete" });
    const service = await getService(ctx.client, ctx.tenant.id, uuid.parse(id));
    await deleteService(ctx.client, service.id);
    return undefined;
  });
  if (!result.ok) return result;
  refresh();
  redirect("/services?deleted=1");
}

/** The link table's rows: { id, durationOverride, priceOverride }. */
const drafts = z.array(
  z.object({ id: z.string(), durationOverride: z.unknown(), priceOverride: z.unknown() }),
);

/**
 * Who performs the service (Task 7.1). Rows the caller can't change are sent
 * back as they were; the database only checks branch scope on rows that change.
 */
export async function saveServiceStaffAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("services.staff", async () => {
    const ctx = await getActionContext();
    const input = serviceStaffSchema.parse({
      staff: drafts.parse(values).map(({ id: staffId, ...rest }) => ({ staffId, ...rest })),
    });
    requireAccess(ctx, { module: "appointments", permission: "core.staff.update" });
    await setServiceStaff(ctx.client, uuid.parse(id), input);
    refresh();
    return undefined;
  });
}

// ── Categories ─────────────────────────────────────────────────────────────

export async function createCategoryAction(values: unknown): Promise<ActionResult> {
  return runAction("services.category_create", async () => {
    const ctx = await getActionContext();
    const { name } = categoryNameSchema.parse(values);
    requireAccess(ctx, { module: "core", permission: "core.service.create" });
    await createServiceCategory(ctx.client, ctx.tenant.id, name);
    refresh();
    return undefined;
  });
}

export async function renameCategoryAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("services.category_rename", async () => {
    const ctx = await getActionContext();
    const { name } = categoryNameSchema.parse(values);
    requireAccess(ctx, { module: "core", permission: "core.service.update" });
    const category = await categoryOf(ctx, id);
    await updateServiceCategory(ctx.client, category.id, { name });
    refresh();
    return undefined;
  });
}

/** Moves a category one place up or down (swaps sort with its neighbour). */
export async function moveCategoryAction(id: string, direction: unknown): Promise<ActionResult> {
  return runAction("services.category_move", async () => {
    const ctx = await getActionContext();
    const dir = z.enum(["up", "down"]).parse(direction);
    requireAccess(ctx, { module: "core", permission: "core.service.update" });
    const categories = await listServiceCategories(ctx.client, ctx.tenant.id);
    const index = categories.findIndex((c) => c.id === uuid.parse(id));
    if (index === -1) throw new AppError("NOT_FOUND", { message: "Category not found." });
    const other = categories[dir === "up" ? index - 1 : index + 1];
    if (!other) return undefined;
    // Renumber in the new order so equal sort values can't block a move.
    const order = categories.map((c) => c.id);
    [order[index], order[categories.indexOf(other)]] = [other.id, categories[index].id];
    for (const [sort, categoryId] of order.entries()) {
      if (categories.find((c) => c.id === categoryId)?.sort !== sort) {
        await updateServiceCategory(ctx.client, categoryId, { sort });
      }
    }
    refresh();
    return undefined;
  });
}

export async function deleteCategoryAction(id: string): Promise<ActionResult> {
  return runAction("services.category_delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: "core", permission: "core.service.delete" });
    const category = await categoryOf(ctx, id);
    await deleteServiceCategory(ctx.client, category.id);
    refresh();
    return undefined;
  });
}
