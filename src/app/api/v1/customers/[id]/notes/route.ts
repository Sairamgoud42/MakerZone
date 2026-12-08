// /api/v1/customers/{id}/notes (FR-CRM-02, Task 8.1), with the CRM module
//   GET   { data }: the customer's notes, pinned first, then newest first
//         (crm.note.view)
//   POST  { body, isPinned? }: adds one (crm.note.create); 201 with the note
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { createNoteSchema } from "@/modules/crm";
import { createCustomerNote, listCustomerNotes } from "@/modules/crm/server";
import { getCustomer } from "@/modules/customers/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]/notes">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.view" });
    await getCustomer(ctx.client, ctx.tenant.id, id);
    return { data: await listCustomerNotes(ctx.client, ctx.tenant.id, id) };
  },
  { name: "/api/v1/customers/[id]/notes" },
);

export const POST = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]/notes">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, createNoteSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.create" });
    const note = await createCustomerNote(ctx.client, ctx.tenant.id, id, input);
    return Response.json(note, { status: 201 });
  },
  { name: "/api/v1/customers/[id]/notes" },
);
