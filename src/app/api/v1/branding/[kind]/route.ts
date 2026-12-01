// /api/v1/branding/{logo|favicon} (FR-BA-03, business_admin.settings.update)
//   PUT     { path } attaches an image the caller has uploaded to the
//           tenant-files bucket at {tenant_id}/branding/{kind}/{uuid}.{ext}.
//           The database checks the path and the stored type and size, and
//           replaces (soft-deletes) the previous image.
//   DELETE  removes the image (204).
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { attachBrandingFileSchema, brandingFileKindSchema } from "@/modules/tenants";
import {
  getBranding,
  getRequestContext,
  invalidateHostCache,
  removeBrandingFile,
  requireAccess,
  setBrandingFile,
} from "@/modules/tenants/server";

const paramsSchema = z.object({ kind: brandingFileKindSchema });
const UPDATE = { module: "business_admin", permission: "business_admin.settings.update" } as const;

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/branding/[kind]">) => {
    const ctx = await getRequestContext(request);
    const { kind } = await parseParams(context.params, paramsSchema);
    const { path } = await parseJson(request, attachBrandingFileSchema);
    requireAccess(ctx, UPDATE);
    await setBrandingFile(ctx.client, ctx.tenant.id, kind, path);
    invalidateHostCache();
    return getBranding(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/branding/[kind]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/branding/[kind]">) => {
    const ctx = await getRequestContext(request);
    const { kind } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, UPDATE);
    await removeBrandingFile(ctx.client, ctx.tenant.id, kind);
    invalidateHostCache();
    return undefined;
  },
  { name: "/api/v1/branding/[kind]" },
);
