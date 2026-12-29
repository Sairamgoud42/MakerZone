// /api/v1/customers/{id}/communications/{contactId} (FR-CRM-06, Task 11.6), with the CRM module
//   DELETE  removes a logged call or contact: one the caller logged
//           (crm.note.create), or anyone's (crm.note.delete); 204
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { deleteCustomerContact } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid(), contactId: z.uuid() });

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]/communications/[contactId]">) => {
    const ctx = await getRequestContext(request);
    const { id, contactId } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.create" });
    await deleteCustomerContact(ctx.client, ctx.tenant.id, id, contactId);
  },
  { name: "/api/v1/customers/[id]/communications/[contactId]" },
);
