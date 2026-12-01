"use server";

// Feature flag changes from the admin pages. Same services as /api/v1/admin/flags.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { FLAG_KEY, flagRuleSchema, reasonSchema, saveFlagSchema } from "@/modules/saas";
import {
  deleteFlag,
  explainFlag,
  saveFlag,
  setFlagRule,
  type FlagExplanation,
} from "@/modules/saas/server";

import { requireAdminAction } from "../_lib/require-admin-action";

const flagKey = z.string().max(100).regex(FLAG_KEY, {
  error: "Use area.name: lowercase words joined by dots, e.g. appointments.waitlist.",
});
const superAdmin = () => requireAdminAction(["super_admin"]);

export async function createFlagAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("admin.flags.create", async () => {
    const { key, ...rest } = z
      .object({ key: flagKey })
      .and(saveFlagSchema.required({ description: true }))
      .parse(values);
    const ctx = await superAdmin();
    await saveFlag(ctx.client, key, rest);
    return key;
  });
  if (result.ok) redirect(`/flags/${result.data}`);
  return result;
}

export async function saveFlagAction(key: string, values: unknown): Promise<ActionResult> {
  return runAction("admin.flags.save", async () => {
    const ctx = await superAdmin();
    await saveFlag(ctx.client, flagKey.parse(key), saveFlagSchema.parse(values));
    refresh();
    return undefined;
  });
}

export async function setFlagRuleAction(key: string, values: unknown): Promise<ActionResult> {
  return runAction("admin.flags.rule", async () => {
    const ctx = await superAdmin();
    await setFlagRule(ctx.client, flagKey.parse(key), flagRuleSchema.parse(values));
    refresh();
    return undefined;
  });
}

export async function deleteFlagAction(key: string, values: unknown): Promise<ActionResult> {
  const result = await runAction("admin.flags.delete", async () => {
    const ctx = await superAdmin();
    await deleteFlag(ctx.client, flagKey.parse(key), reasonSchema.parse(values).reason);
    return undefined;
  });
  if (result.ok) redirect("/flags");
  return result;
}

export async function explainFlagAction(
  key: string,
  business: string,
): Promise<ActionResult<FlagExplanation>> {
  return runAction("admin.flags.explain", async () => {
    const ctx = await requireAdminAction();
    return explainFlag(
      ctx.client,
      flagKey.parse(key),
      z.string().trim().min(1).max(63).parse(business),
    );
  });
}
