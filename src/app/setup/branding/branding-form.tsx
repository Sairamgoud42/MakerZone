"use client";

import { useTransition } from "react";
import { useForm, useWatch, type UseFormReturn } from "react-hook-form";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { brandStyle, isHexColour } from "@/lib/theme/brand";
import { THEMES } from "@/modules/tenants";
import type { TenantSetup } from "@/modules/tenants/server";

import { SkipButton } from "../_components/step-buttons";
import { saveBrandingAction } from "../actions";

interface BrandingValues {
  appName: string;
  primaryColour: string;
  secondaryColour: string;
  theme: (typeof THEMES)[number];
}

const THEME_LABEL = { system: "Match the device", light: "Light", dark: "Dark" } as const;

const SELECT =
  "h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30";

function ColourField({
  form,
  name,
  label,
}: {
  form: UseFormReturn<BrandingValues>;
  name: "primaryColour" | "secondaryColour";
  label: string;
}) {
  const value = useWatch({ control: form.control, name });
  return (
    <div className="flex items-end gap-2">
      <div className="flex-1">
        <FormField
          label={label}
          placeholder="#7c3aed"
          error={form.formState.errors[name]?.message}
          {...form.register(name)}
        />
      </div>
      <input
        type="color"
        aria-label={`Pick the ${label.toLowerCase()}`}
        className="mb-0.5 h-9 w-12 cursor-pointer rounded-md border bg-transparent"
        value={isHexColour(value) && value.length === 7 ? value : "#7c3aed"}
        onChange={(event) =>
          form.setValue(name, event.target.value, { shouldDirty: true, shouldValidate: false })
        }
      />
    </div>
  );
}

export function BrandingForm({
  initial,
  businessName,
}: {
  initial: TenantSetup["branding"];
  businessName: string;
}) {
  const [pending, startTransition] = useTransition();
  const form = useForm<BrandingValues>({
    defaultValues: {
      appName: initial.appName ?? "",
      primaryColour: initial.primaryColour ?? "",
      secondaryColour: initial.secondaryColour ?? "",
      theme: initial.theme,
    },
  });
  const { errors } = form.formState;
  const primary = useWatch({ control: form.control, name: "primaryColour" });
  const appName = useWatch({ control: form.control, name: "appName" });

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await saveBrandingAction(values);
      if (!result.ok) applyActionError(form, result.error);
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message} />
      <FormField
        label="App name (optional)"
        hint="Shown to your customers instead of your business name."
        error={errors.appName?.message}
        {...form.register("appName")}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <ColourField form={form} name="primaryColour" label="Main colour" />
        <ColourField form={form} name="secondaryColour" label="Accent colour" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="theme">Theme for your customers</Label>
        <select id="theme" className={SELECT} {...form.register("theme")}>
          {THEMES.map((theme) => (
            <option key={theme} value={theme}>
              {THEME_LABEL[theme]}
            </option>
          ))}
        </select>
      </div>

      <div
        className="flex items-center justify-between gap-3 rounded-lg border p-4"
        style={brandStyle(isHexColour(primary) ? primary : null)}
        role="group"
        aria-label="Preview"
      >
        <span className="font-heading font-semibold">{appName.trim() || businessName}</span>
        <Button type="button" size="sm" tabIndex={-1}>
          Book now
        </Button>
      </div>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save and continue"}
        </Button>
        <SkipButton step="branding" />
      </div>
    </form>
  );
}
