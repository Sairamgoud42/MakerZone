// /api/v1/customers/{id}/notes/{noteId} (FR-CRM-02, Task 8.1), with the CRM module
//   PATCH   { body?, isPinned? }: changes the text, the pin or both
//           (crm.note.update); 200 with the note
//   DELETE  takes it away (crm.note.delete); 204
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updateNoteSchema } from "@/modules/crm";
import { deleteCustomerNote, updateCustomerNote } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid(), noteId: z.uuid() });

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]/notes/[noteId]">) => {
    const ctx = await getRequestContext(request);
    const { id, noteId } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateNoteSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.update" });
    return updateCustomerNote(ctx.client, ctx.tenant.id, id, noteId, input);
  },
  { name: "/api/v1/customers/[id]/notes/[noteId]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]/notes/[noteId]">) => {
    const ctx = await getRequestContext(request);
    const { id, noteId } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.delete" });
    await deleteCustomerNote(ctx.client, ctx.tenant.id, id, noteId);
  },
  { name: "/api/v1/customers/[id]/notes/[noteId]" },
);
