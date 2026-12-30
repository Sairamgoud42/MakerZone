"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTransition } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { ChoiceCard } from "@/components/shared/choice-card";
import { Button } from "@/components/ui/button";
import { isModuleKey, moduleRegistry } from "@/modules/registry";
import { BUSINESS_TYPES, BUSINESS_TYPE_LABELS, provisionTenantSchema } from "@/modules/tenants";
import type { TrialPlan } from "@/modules/tenants/server";

import { createBusinessAction } from "./actions";

const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

function planModules(plan: TrialPlan): string {
  const names = plan.modules.filter(isModuleKey).map((key) => moduleRegistry[key].name);
  return names.length > 0 ? names.join(", ") : "Core features";
}

/** "Glow Salon & Spa" → "glow-salon-spa" (the user can still edit it). */
function suggestSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export function CreateBusinessForm({
  platformDomain,
  plans,
}: {
  platformDomain: string;
  plans: TrialPlan[];
}) {
  const [pending, startTransition] = useTransition();
  const form = useForm<
    z.input<typeof provisionTenantSchema>,
    unknown,
    z.output<typeof provisionTenantSchema>
  >({
    resolver: zodResolver(provisionTenantSchema),
    defaultValues: {
      displayName: "",
      legalName: "",
      slug: "",
      businessType: "salon",
      planKey: plans[0]?.key,
    },
  });
  const { errors, dirtyFields } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await createBusinessAction(values);
      if (!result.ok) applyActionError(form, result.error);
    }),
  );

  const name = form.register("displayName", {
    onChange: (event: { target: { value: string } }) => {
      if (!dirtyFields.slug) form.setValue("slug", suggestSlug(event.target.value));
      if (!dirtyFields.legalName) form.setValue("legalName", event.target.value);
    },
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message} />
      <FormField label="Business name" error={errors.displayName?.message} {...name} />
      <FormField
        label="Legal name"
        hint="As on your GST registration or invoices."
        error={errors.legalName?.message}
        {...form.register("legalName")}
      />
      <FormField
        label="Address of your booking page"
        hint={`Your page will be at <address>.${platformDomain}`}
        error={errors.slug?.message}
        {...form.register("slug")}
      />
      <SelectField
        label="Type of business"
        options={BUSINESS_TYPES.map((type) => ({ value: type, label: BUSINESS_TYPE_LABELS[type] }))}
        {...form.register("businessType")}
      />
      {plans.length > 0 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-sm font-medium">Plan</legend>
          {plans.map((plan) => (
            <ChoiceCard key={plan.key} type="radio" value={plan.key} {...form.register("planKey")}>
              <span className="flex flex-1 flex-col gap-0.5">
                <span className="flex flex-wrap justify-between gap-2 text-sm font-medium">
                  <span>{plan.name}</span>
                  {plan.monthlyPrice !== null && (
                    <span className="tabular-nums">
                      {rupees.format(plan.monthlyPrice)}
                      <span className="font-normal text-muted-foreground"> / month + GST</span>
                    </span>
                  )}
                </span>
                {plan.description && (
                  <span className="text-sm text-muted-foreground">{plan.description}</span>
                )}
                <span className="text-xs text-muted-foreground">Includes: {planModules(plan)}</span>
              </span>
            </ChoiceCard>
          ))}
          <p className="text-sm text-muted-foreground">
            {plans[0]?.trialDays ?? 14}-day free trial on any plan. You can change plans later.
          </p>
          {errors.planKey?.message && (
            <p className="text-sm text-destructive">{errors.planKey.message}</p>
          )}
        </fieldset>
      )}
      <Button type="submit" size="lg" disabled={pending}>
        {pending ? "Setting up…" : "Start my free trial"}
      </Button>
    </form>
  );
}
