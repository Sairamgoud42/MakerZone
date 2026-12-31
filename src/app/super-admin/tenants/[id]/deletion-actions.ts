"use server";

// Cancels a scheduled account deletion from the business's admin page (Super
// Admins). Same service as POST /api/v1/admin/tenants/{id}/deletion/cancel.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { dispatchSoon } from "@/modules/notifications/server";
import { adminCancelDeletionSchema } from "@/modules/privacy";
import { adminCancelAccountDeletion } from "@/modules/privacy/server";

import { requireAdminAction } from "../../_lib/require-admin-action";

const inputSchema = adminCancelDeletionSchema.extend({ tenantId: z.uuid() });

export async function cancelDeletionAction(values: unknown): Promise<ActionResult> {
  return runAction("admin.tenants.deletion.cancel", async () => {
    const input = inputSchema.parse(values);
    const ctx = await requireAdminAction(["super_admin"]);
    await adminCancelAccountDeletion(ctx.client, input.tenantId, input.reason);
    dispatchSoon(); // the owners' emails
    refresh();
    return undefined;
  });
}
