"use server";

// Module catalogue changes from the admin page (Super Admins). Same services
// as PATCH /api/v1/admin/modules/{key} and …/dependencies/{requires}.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { DEPENDENCY_TYPES, MODULE_KEY, updateModuleSchema } from "@/modules/saas";
import { setModuleDependency, updateModule } from "@/modules/saas/server";

import { requireAdminAction } from "../_lib/require-admin-action";

const key = z.string().regex(MODULE_KEY);

export async function updateModuleAction(
  moduleKey: string,
  values: unknown,
): Promise<ActionResult<{ businessesRecomputed: number }>> {
  return runAction("admin.modules.update", async () => {
    const ctx = await requireAdminAction(["super_admin"]);
    const result = await updateModule(
      ctx.client,
      key.parse(moduleKey),
      updateModuleSchema.parse(values),
    );
    refresh();
    return result;
  });
}

export async function setDependencyAction(
  moduleKey: string,
  requires: string,
  type: unknown,
): Promise<ActionResult<{ businessesRecomputed: number }>> {
  return runAction("admin.modules.dependency", async () => {
    const ctx = await requireAdminAction(["super_admin"]);
    const result = await setModuleDependency(
      ctx.client,
      key.parse(moduleKey),
      key.parse(requires),
      z.enum(DEPENDENCY_TYPES).nullable().parse(type),
    );
    refresh();
    return result;
  });
}
