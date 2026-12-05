// POST /api/v1/files/upload-url (FR-CORE-10): a signed URL to upload one file
// for a purpose and record, e.g. { purpose: "customer_document", entityId,
// mime: "application/pdf", size: 52311 }. Returns { path, uploadUrl, token,
// bucket, maxBytes, warnings }: PUT the file to uploadUrl (or uploadToSignedUrl
// with the token), then POST /api/v1/files { purpose, entityId, path, name }.
// Permission: the purpose's upload permission (core.customer.update for
// customer documents); prepare_file_upload checks it again with the record.
// The plan's file storage: 402 when the file would not fit; `warnings` once
// the soft limit is reached (Task 6.13).
import { parseJson, route } from "@/lib/http";
import { FILE_PURPOSE_RULES, uploadUrlSchema } from "@/modules/core";
import { prepareUpload } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, uploadUrlSchema);
    const { warnings } = requireAccess(ctx, {
      module: "core",
      permission: FILE_PURPOSE_RULES[input.purpose].uploadPermission,
      quota: { metric: "storage_bytes", add: input.size },
    });
    return { ...(await prepareUpload(ctx.client, ctx.tenant.id, input)), warnings };
  },
  { name: "/api/v1/files/upload-url" },
);
