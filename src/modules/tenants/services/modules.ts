/**
 * Module activation (FR-BA-09): switch one product module on or off for the
 * active business, dependency aware. Writes through set_enabled_modules()
 * (permission, plan and hard dependencies checked again; audited).
 */
import "server-only";

import { AppError } from "@/lib/errors";
import { isModuleKey, type ModuleKey } from "@/modules/registry";

import { listNames, toggleModules } from "../modules";
import type { RequestContext } from "./request-context";
import { setEnabledModules } from "./onboarding";

export interface ModuleToggled {
  key: ModuleKey;
  enabled: boolean;
  /** Modules turned on with it because it needs them. */
  alsoOn: ModuleKey[];
  /** What is on afterwards (the database's answer). */
  enabledModules: string[];
}

export async function switchModule(
  ctx: Pick<RequestContext, "client" | "tenant" | "entitlements" | "enabledModules">,
  key: string,
  enabled: boolean,
): Promise<ModuleToggled> {
  if (!isModuleKey(key)) throw new AppError("NOT_FOUND", { message: "Unknown module." });

  const plan = toggleModules(ctx, key, enabled);
  if (!plan.ok) {
    throw plan.reason === "not_in_plan"
      ? new AppError("FORBIDDEN", {
          message: `${listNames(plan.modules)} ${plan.modules.length === 1 ? "is" : "are"} not in your plan. Upgrade to use it.`,
          details: { reason: "not_in_plan", modules: plan.modules },
        })
      : new AppError("CONFLICT", {
          message: `${listNames(plan.modules)} ${plan.modules.length === 1 ? "needs" : "need"} this module. Turn ${plan.modules.length === 1 ? "it" : "them"} off first.`,
          details: { reason: "needed_by", modules: plan.modules },
        });
  }

  const enabledModules = await setEnabledModules(ctx.client, ctx.tenant.id, plan.modules);
  return { key, enabled, alsoOn: plan.alsoOn, enabledModules };
}
