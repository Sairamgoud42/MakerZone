"use server";

// Platform settings from the admin page (Super Admins). Same service as
// PUT /api/v1/admin/settings/{key}.
import { refresh, updateTag } from "next/cache";

import { AppError } from "@/lib/errors";
import { runAction, type ActionResult } from "@/lib/http";
import { isSettingKey, setSettingSchema } from "@/modules/saas";
import { PLATFORM_NOTICE_TAG, setSetting } from "@/modules/saas/server";

import { requireAdminAction } from "../_lib/require-admin-action";

export async function setSettingAction(key: string, values: unknown): Promise<ActionResult> {
  return runAction("admin.settings.set", async () => {
    const ctx = await requireAdminAction(["super_admin"]);
    if (!isSettingKey(key)) throw new AppError("NOT_FOUND", { message: "Unknown setting." });
    const { value, reason } = setSettingSchema.parse(values);
    await setSetting(ctx.client, key, value, reason);
    // The banner is cached for everyone: show the change at once.
    if (key === "ops.maintenance_banner") updateTag(PLATFORM_NOTICE_TAG);
    refresh();
    return undefined;
  });
}
