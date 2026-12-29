"use server";

// Consultation types from the workspace (Task 11.4). Same guards and service as
// /api/v1/consultation-types; the database function checks again and audits.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { consultationTypeSchema } from "@/modules/clinic";
import { setConsultationType } from "@/modules/clinic/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

export async function setConsultationTypeAction(
  serviceId: string,
  kind: unknown,
): Promise<ActionResult> {
  return runAction("consultation_types.set", async () => {
    const ctx = await getActionContext();
    const input = consultationTypeSchema.parse({ kind });
    requireAccess(ctx, { module: "clinic", permission: "core.service.update" });
    await setConsultationType(ctx.client, ctx.tenant.id, z.uuid().parse(serviceId), input.kind);
    refresh();
    return undefined;
  });
}
