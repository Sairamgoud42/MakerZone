"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTransition } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { BUSINESS_TYPES, provisionTenantSchema } from "@/modules/tenants";

import { createBusinessAction } from "./actions";

const TYPE_LABEL: Record<(typeof BUSINESS_TYPES)[number], string> = {
  salon: "Salon",
  spa: "Spa",
  clinic: "Clinic",
  consultant: "Consultant",
  fitness: "Fitness studio",
  retail: "Retail shop",
  other: "Something else",
};

/** "Glow Salon & Spa" → "glow-salon-spa" (the user can still edit it). */
function suggestSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export function CreateBusinessForm({ platformDomain }: { platformDomain: string }) {
  const [pending, startTransition] = useTransition();
  const form = useForm<
    z.input<typeof provisionTenantSchema>,
    unknown,
    z.output<typeof provisionTenantSchema>
  >({
    resolver: zodResolver(provisionTenantSchema),
    defaultValues: { displayName: "", legalName: "", slug: "", businessType: "salon" },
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
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="businessType">Type of business</Label>
        <select
          id="businessType"
          className="h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
          {...form.register("businessType")}
        >
          {BUSINESS_TYPES.map((type) => (
            <option key={type} value={type}>
              {TYPE_LABEL[type]}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Setting up…" : "Start my free trial"}
      </Button>
    </form>
  );
}
