"use server";

// Platform user changes from the admin page (Super Admins). Same services as
// /api/v1/admin/platform-users.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { addPlatformUserSchema, reasonSchema, updatePlatformUserSchema } from "@/modules/saas";
import { addPlatformUser, resetPlatformUserMfa, updatePlatformUser } from "@/modules/saas/server";

import { requireAdminAction } from "../_lib/require-admin-action";

const userId = z.uuid();
const superAdmin = () => requireAdminAction(["super_admin"]);

export async function addPlatformUserAction(values: unknown): Promise<ActionResult> {
  return runAction("admin.platform_users.add", async () => {
    const ctx = await superAdmin();
    await addPlatformUser(ctx.client, addPlatformUserSchema.parse(values));
    refresh();
    return undefined;
  });
}

export async function updatePlatformUserAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("admin.platform_users.update", async () => {
    const ctx = await superAdmin();
    await updatePlatformUser(ctx.client, userId.parse(id), updatePlatformUserSchema.parse(values));
    refresh();
    return undefined;
  });
}

export async function resetMfaAction(id: string, values: unknown): Promise<ActionResult<number>> {
  return runAction("admin.platform_users.reset_mfa", async () => {
    const ctx = await superAdmin();
    const removed = await resetPlatformUserMfa(
      ctx.client,
      userId.parse(id),
      reasonSchema.parse(values).reason,
    );
    refresh();
    return removed;
  });
}
