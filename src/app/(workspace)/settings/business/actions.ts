"use server";

// Business profile and settings from the settings page. Same services as
// PATCH /api/v1/business and /api/v1/business/settings.
import { refresh } from "next/cache";

import { runAction, type ActionResult } from "@/lib/http";
import { discountSettingsSchema } from "@/modules/core";
import { updateDiscountSettings } from "@/modules/core/server";
import { businessProfileSchema, businessSettingsSchema } from "@/modules/tenants";
import {
  getActionContext,
  invalidateHostCache,
  requireAccess,
  updateBusinessProfile,
  updateBusinessSettings,
} from "@/modules/tenants/server";

const UPDATE = { module: "business_admin", permission: "business_admin.settings.update" } as const;

export async function saveProfileAction(values: unknown): Promise<ActionResult> {
  return runAction("business.profile", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, UPDATE);
    await updateBusinessProfile(ctx.client, ctx.tenant.id, businessProfileSchema.parse(values));
    invalidateHostCache();
    refresh();
    return undefined;
  });
}

export async function saveSettingsAction(values: unknown): Promise<ActionResult> {
  return runAction("business.settings", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, UPDATE);
    await updateBusinessSettings(ctx.client, ctx.tenant.id, businessSettingsSchema.parse(values));
    refresh();
    return undefined;
  });
}

export async function saveDiscountSettingsAction(values: unknown): Promise<ActionResult> {
  return runAction("business.discounts", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, UPDATE);
    await updateDiscountSettings(ctx.client, ctx.tenant.id, discountSettingsSchema.parse(values));
    refresh();
    return undefined;
  });
}
