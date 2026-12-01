import type { Metadata } from "next";
import { Suspense } from "react";

import { moduleRegistry } from "@/modules/registry";
import { MODULE_BLURBS, selectableModules, suggestedModules } from "@/modules/tenants";
import { getTenantSetup } from "@/modules/tenants/server";

import { StepLoading, StepShell } from "../_components/step-shell";
import { requireSetupPage } from "../_lib/require-setup";
import { ModulesForm, type ModuleOption } from "./modules-form";

export const metadata: Metadata = { title: "Choose modules" };

async function Modules() {
  const { ctx, progress } = await requireSetupPage();
  const setup = await getTenantSetup(ctx.client, ctx.tenant.id);
  const entitled = Object.keys(ctx.entitlements);
  const selectable = selectableModules(entitled);

  // First visit: the suggestions for this type of business. Later: what is on now.
  const initial = progress.steps.module_selection
    ? selectable.filter((key) => setup.enabledModules.includes(key))
    : suggestedModules(setup.businessType, entitled);

  const options: ModuleOption[] = selectable.map((key) => ({
    key,
    name: moduleRegistry[key].name,
    blurb: MODULE_BLURBS[key] ?? null,
  }));

  return (
    <StepShell
      slug="modules"
      description="Pick what you will use. We suggested modules for your type of business; anything a module needs is turned on with it. You can change this any time."
    >
      {options.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Your plan includes only the core features, which are always on.
        </p>
      ) : null}
      <ModulesForm options={options} initial={initial} />
    </StepShell>
  );
}

export default function ModulesPage() {
  return (
    <Suspense fallback={<StepLoading />}>
      <Modules />
    </Suspense>
  );
}
