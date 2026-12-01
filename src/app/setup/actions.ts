"use server";

// Setup wizard steps (§8.A). Each saves through the same services as the REST
// API, marks its step done (or skipped) and moves on to the next unfinished
// step; after the last one, the dashboard.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import {
  brandingSchema,
  completeStepSchema,
  createInvitationSchema,
  initialSettingsSchema,
  moduleSelectionSchema,
  nextWizardStep,
  updateBranchSchema,
  type StepStatus,
  type WizardStepSlug,
} from "@/modules/tenants";
import {
  completeOnboardingStep,
  createInvitation,
  getActionContext,
  setEnabledModules,
  updateBranch,
  updateBranding,
  updateInitialSettings,
  type RequestContext,
} from "@/modules/tenants/server";

/** Marks the step and returns where to go next. */
async function finishStep(
  ctx: RequestContext,
  slug: WizardStepSlug,
  status: StepStatus = "done",
): Promise<string> {
  const progress = await completeOnboardingStep(ctx.client, ctx.tenant.id, slug, status);
  const next = nextWizardStep(progress);
  return next ? `/setup/${next.slug}` : "/dashboard";
}

/** On success: refresh the step list and go to the next step. */
function moveOn(result: ActionResult<string>): ActionResult {
  if (!result.ok) return result;
  refresh();
  redirect(result.data);
}

/** "Continue" / "Skip for now" on steps without a form of their own. */
export async function completeStepAction(values: unknown): Promise<ActionResult> {
  return moveOn(
    await runAction("setup.complete_step", async () => {
      const { step, status } = completeStepSchema.parse(values);
      return finishStep(await getActionContext(), step, status);
    }),
  );
}

export async function saveModulesAction(values: unknown): Promise<ActionResult> {
  return moveOn(
    await runAction("setup.modules", async () => {
      const ctx = await getActionContext();
      const { modules } = moduleSelectionSchema.parse(values);
      await setEnabledModules(ctx.client, ctx.tenant.id, modules);
      return finishStep(ctx, "modules");
    }),
  );
}

export async function saveBranchAction(branchId: string, values: unknown): Promise<ActionResult> {
  return moveOn(
    await runAction("setup.branch", async () => {
      const ctx = await getActionContext();
      await updateBranch(ctx.client, z.uuid().parse(branchId), updateBranchSchema.parse(values));
      return finishStep(ctx, "branch");
    }),
  );
}

/** Sends one invitation and stays on the step, so more people can be invited. */
export async function inviteAction(
  values: unknown,
): Promise<ActionResult<{ email: string; emailSent: boolean }>> {
  const result = await runAction("setup.invite", async () => {
    const ctx = await getActionContext();
    const sent = await createInvitation(
      ctx.client,
      ctx.tenant.id,
      createInvitationSchema.parse(values),
    );
    return { email: sent.email, emailSent: sent.emailSent };
  });
  if (result.ok) refresh();
  return result;
}

export async function saveBrandingAction(values: unknown): Promise<ActionResult> {
  return moveOn(
    await runAction("setup.branding", async () => {
      const ctx = await getActionContext();
      await updateBranding(ctx.client, ctx.tenant.id, brandingSchema.parse(values));
      return finishStep(ctx, "branding");
    }),
  );
}

export async function saveSettingsAction(values: unknown): Promise<ActionResult> {
  return moveOn(
    await runAction("setup.settings", async () => {
      const ctx = await getActionContext();
      await updateInitialSettings(ctx.client, ctx.tenant.id, initialSettingsSchema.parse(values));
      return finishStep(ctx, "settings");
    }),
  );
}
