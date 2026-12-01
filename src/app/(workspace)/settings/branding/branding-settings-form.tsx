"use client";

import { useTransition } from "react";
import { useForm, useWatch, type UseFormReturn } from "react-hook-form";
import { toast } from "sonner";

import { ColourField } from "@/app/_components/colour-field";
import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { brandStyle, isHexColour } from "@/lib/theme/brand";
import { THEMES } from "@/modules/tenants";
import type { Branding } from "@/modules/tenants/server";

import { saveBrandingSettingsAction } from "./actions";

interface Values {
  appName: string;
  primaryColour: string;
  secondaryColour: string;
  theme: (typeof THEMES)[number];
  emailFromName: string;
  invoiceFooter: string;
}

const THEME_OPTIONS = [
  { value: "system", label: "Match the device" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

function BrandColour({
  form,
  name,
  label,
  disabled,
}: {
  form: UseFormReturn<Values>;
  name: "primaryColour" | "secondaryColour";
  label: string;
  disabled: boolean;
}) {
  const value = useWatch({ control: form.control, name });
  return (
    <ColourField
      label={label}
      value={value}
      disabled={disabled}
      error={form.formState.errors[name]?.message}
      onPick={(hex) => form.setValue(name, hex, { shouldDirty: true, shouldValidate: false })}
      {...form.register(name)}
    />
  );
}

export function BrandingSettingsForm({
  branding,
  businessName,
  disabled,
}: {
  branding: Branding;
  businessName: string;
  disabled: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const form = useForm<Values>({
    defaultValues: {
      appName: branding.appName ?? "",
      primaryColour: branding.primaryColour ?? "",
      secondaryColour: branding.secondaryColour ?? "",
      theme: branding.theme,
      emailFromName: branding.emailFromName ?? "",
      invoiceFooter: branding.invoiceFooter ?? "",
    },
  });
  const { errors } = form.formState;
  const [primary, secondary, appName] = useWatch({
    control: form.control,
    name: ["primaryColour", "secondaryColour", "appName"],
  });
  const name = appName.trim() || businessName;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await saveBrandingSettingsAction(values);
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      form.reset(values);
      toast.success("Branding saved.");
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message} />
      <FormField
        label="App name (optional)"
        hint="Shown to your customers instead of your business name."
        error={errors.appName?.message}
        disabled={disabled}
        {...form.register("appName")}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <BrandColour form={form} name="primaryColour" label="Main colour" disabled={disabled} />
        <BrandColour form={form} name="secondaryColour" label="Accent colour" disabled={disabled} />
      </div>
      <SelectField
        label="Theme for your customers"
        options={THEME_OPTIONS}
        disabled={disabled}
        error={errors.theme?.message}
        {...form.register("theme")}
      />
      <FormField
        label="Email sender name (optional)"
        hint="The name your customers see on emails from you. Defaults to the app or business name."
        error={errors.emailFromName?.message}
        disabled={disabled}
        {...form.register("emailFromName")}
      />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="invoiceFooter">Invoice footer (optional)</Label>
        <textarea
          id="invoiceFooter"
          rows={3}
          disabled={disabled}
          aria-invalid={errors.invoiceFooter ? true : undefined}
          aria-describedby="invoiceFooter-message"
          className="rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive dark:bg-input/30"
          {...form.register("invoiceFooter")}
        />
        <p
          id="invoiceFooter-message"
          className={
            errors.invoiceFooter ? "text-sm text-destructive" : "text-sm text-muted-foreground"
          }
        >
          {errors.invoiceFooter?.message ??
            "Printed at the bottom of every invoice, e.g. bank details or a thank-you note."}
        </p>
      </div>

      <div
        className="flex items-center justify-between gap-3 rounded-lg border p-4"
        style={brandStyle(isHexColour(primary) ? primary : null)}
        role="group"
        aria-label="Preview"
      >
        <span className="flex items-center gap-2 font-heading font-semibold">
          {branding.logo?.url && (
            // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL from private storage
            <img src={branding.logo.url} alt="" className="h-8 w-auto max-w-32 object-contain" />
          )}
          {name}
        </span>
        <span className="flex items-center gap-2">
          {isHexColour(secondary) && (
            <span
              aria-hidden
              className="size-4 rounded-full border"
              style={{ backgroundColor: secondary }}
            />
          )}
          <Button type="button" size="sm" tabIndex={-1}>
            Book now
          </Button>
        </span>
      </div>

      {!disabled && (
        <div>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save branding"}
          </Button>
        </div>
      )}
    </form>
  );
}
