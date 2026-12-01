"use server";

// Branding from the settings page (FR-BA-03). Same guard and services as
// /api/v1/branding and /api/v1/branding/{kind}; the database checks again.
import { refresh } from "next/cache";

import { runAction, type ActionResult } from "@/lib/http";
import {
  attachBrandingFileSchema,
  brandingFileKindSchema,
  brandingSettingsSchema,
} from "@/modules/tenants";
import {
  getActionContext,
  invalidateHostCache,
  removeBrandingFile,
  requireAccess,
  setBrandingFile,
  updateBrandingSettings,
} from "@/modules/tenants/server";

const UPDATE = { module: "business_admin", permission: "business_admin.settings.update" } as const;

export async function saveBrandingSettingsAction(values: unknown): Promise<ActionResult> {
  return runAction("branding.settings", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, UPDATE);
    await updateBrandingSettings(ctx.client, ctx.tenant.id, brandingSettingsSchema.parse(values));
    invalidateHostCache();
    refresh();
    return undefined;
  });
}

/** Attaches an image the browser has just uploaded to the business's branding folder. */
export async function attachBrandingFileAction(
  kind: unknown,
  values: unknown,
): Promise<ActionResult> {
  return runAction("branding.file", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, UPDATE);
    const { path } = attachBrandingFileSchema.parse(values);
    await setBrandingFile(ctx.client, ctx.tenant.id, brandingFileKindSchema.parse(kind), path);
    invalidateHostCache();
    refresh();
    return undefined;
  });
}

export async function removeBrandingFileAction(kind: unknown): Promise<ActionResult> {
  return runAction("branding.file_removed", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, UPDATE);
    await removeBrandingFile(ctx.client, ctx.tenant.id, brandingFileKindSchema.parse(kind));
    invalidateHostCache();
    refresh();
    return undefined;
  });
}
