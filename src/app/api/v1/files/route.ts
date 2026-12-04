// /api/v1/files (FR-CORE-10): a record's files.
//   GET   ?purpose=customer_document&entityId= newest first (the purpose's
//         view permission; RLS checks it again)
//   POST  { purpose, entityId, path, name } records an upload made to the URL
//         from POST /api/v1/files/upload-url (201). The content is checked
//         first: a file that isn't an allowed type is deleted (422).
import { parseJson, parseQuery, route } from "@/lib/http";
import { FILE_PURPOSE_RULES, listFilesQuerySchema, registerFileSchema } from "@/modules/core";
import { listFiles, registerUpload } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const query = parseQuery(request, listFilesQuerySchema);
    requireAccess(ctx, {
      module: "core",
      permission: FILE_PURPOSE_RULES[query.purpose].viewPermission,
    });
    return listFiles(ctx.client, ctx.tenant.id, query);
  },
  { name: "/api/v1/files" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, registerFileSchema);
    requireAccess(ctx, {
      module: "core",
      permission: FILE_PURPOSE_RULES[input.purpose].uploadPermission,
    });
    return Response.json(await registerUpload(ctx.client, ctx.tenant.id, input), { status: 201 });
  },
  { name: "/api/v1/files" },
);
