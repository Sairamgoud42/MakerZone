"use server";

// Tax configuration from the settings page (FR-CORE-05). Same guards and
// services as /api/v1/tax-rates and /api/v1/tax/*; the database checks again.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import {
  STANDARD_GST_RATES,
  calculateTaxSchema,
  createTaxRateSchema,
  taxSettingsSchema,
} from "@/modules/core";
import {
  calculateTax,
  createTaxRate,
  listTaxRates,
  updateTaxRate,
  updateTaxSettings,
  type TaxResult,
} from "@/modules/core/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const UPDATE = { module: "business_admin", permission: "business_admin.settings.update" } as const;

export async function createTaxRateAction(values: unknown): Promise<ActionResult> {
  return runAction("tax.rate_create", async () => {
    const ctx = await getActionContext();
    const input = createTaxRateSchema.parse(values);
    requireAccess(ctx, UPDATE);
    await createTaxRate(ctx.client, ctx.tenant.id, input);
    refresh();
    return undefined;
  });
}

/** Adds the standard GST rates the business doesn't have yet (by name). */
export async function addStandardRatesAction(): Promise<ActionResult<{ added: number }>> {
  return runAction("tax.rate_standard", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, UPDATE);
    const existing = await listTaxRates(ctx.client, ctx.tenant.id, { includeInactive: true });
    const names = new Set(existing.map((r) => r.name.toLowerCase()));
    let added = 0;
    for (const rate of STANDARD_GST_RATES) {
      if (names.has(rate.name.toLowerCase())) continue;
      await createTaxRate(ctx.client, ctx.tenant.id, rate);
      added += 1;
    }
    refresh();
    return { added };
  });
}

export async function setTaxRateActiveAction(id: string, active: boolean): Promise<ActionResult> {
  return runAction("tax.rate_active", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, UPDATE);
    await updateTaxRate(ctx.client, z.uuid().parse(id), { isActive: z.boolean().parse(active) });
    refresh();
    return undefined;
  });
}

export async function saveTaxSettingsAction(values: unknown): Promise<ActionResult> {
  return runAction("tax.settings", async () => {
    const ctx = await getActionContext();
    const input = taxSettingsSchema.parse(values);
    requireAccess(ctx, UPDATE);
    await updateTaxSettings(ctx.client, ctx.tenant.id, input);
    refresh();
    return undefined;
  });
}

/** Preview only: nothing is saved. Any member may try it. */
export async function calculateTaxAction(values: unknown): Promise<ActionResult<TaxResult>> {
  return runAction("tax.calculate", async () => {
    const ctx = await getActionContext();
    return calculateTax(ctx.client, ctx.tenant.id, calculateTaxSchema.parse(values));
  });
}
