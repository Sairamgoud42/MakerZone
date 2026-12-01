import type { Metadata } from "next";
import { Suspense } from "react";

import { moduleRegistry } from "@/modules/registry";
import { selectableModules, suggestedModules } from "@/modules/tenants";
import { getTenantSetup } from "@/modules/tenants/server";

import { StepLoading, StepShell } from "../_components/step-shell";
import { requireSetupPage } from "../_lib/require-setup";
import { ModulesForm, type ModuleOption } from "./modules-form";

export const metadata: Metadata = { title: "Choose modules" };

const BLURBS: Partial<Record<string, string>> = {
  appointments: "Calendar, online booking, reminders and staff schedules.",
  crm: "Customer profiles, history, tags and follow-ups.",
  reporting: "Sales, bookings and staff reports.",
  salon: "Services, packages and memberships for salons and spas.",
  clinic: "Patients, doctors and consultations.",
  clinic_records: "Clinical notes and prescriptions.",
  inventory: "Products, stock and purchase orders.",
  ecommerce: "An online shop with orders and payments.",
  integrations: "API keys and connections to other apps.",
};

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
    blurb: BLURBS[key] ?? null,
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
