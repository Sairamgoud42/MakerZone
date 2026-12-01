"use client";

import { useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { BUSINESS_TYPES, BUSINESS_TYPE_LABELS, type BusinessType } from "@/modules/tenants";
import type { BusinessSettings } from "@/modules/tenants/server";

import { saveProfileAction } from "./actions";

interface ProfileValues {
  legalName: string;
  displayName: string;
  businessType: BusinessType;
  pan: string;
  email: string;
  phone: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  pincode: string;
}

const TYPE_OPTIONS = BUSINESS_TYPES.map((type) => ({
  value: type,
  label: BUSINESS_TYPE_LABELS[type],
}));

export function ProfileForm({
  profile,
  disabled,
}: {
  profile: BusinessSettings["profile"];
  disabled: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const form = useForm<ProfileValues>({
    defaultValues: {
      legalName: profile.legalName,
      displayName: profile.displayName,
      businessType: profile.businessType,
      pan: profile.pan ?? "",
      email: profile.email ?? "",
      phone: profile.phone ?? "",
      line1: profile.address.line1 ?? "",
      line2: profile.address.line2 ?? "",
      city: profile.address.city ?? "",
      state: profile.address.state ?? "",
      pincode: profile.address.pincode ?? "",
    },
  });
  const { errors, isDirty } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const { line1, line2, city, state, pincode, ...fields } = values;
      const result = await saveProfileAction({
        ...fields,
        // Keep a country set elsewhere (the form does not edit it).
        address: { ...profile.address, line1, line2, city, state, pincode },
      });
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      toast.success("Profile saved.");
      form.reset(values);
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message} />
      <fieldset disabled={disabled || pending} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Business name"
            error={errors.displayName?.message}
            {...form.register("displayName")}
          />
          <FormField
            label="Legal name"
            hint="As on your GST registration or invoices."
            error={errors.legalName?.message}
            {...form.register("legalName")}
          />
          <SelectField
            label="Type of business"
            options={TYPE_OPTIONS}
            error={errors.businessType?.message}
            {...form.register("businessType")}
          />
          <FormField
            label="PAN (optional)"
            autoComplete="off"
            error={errors.pan?.message}
            {...form.register("pan")}
          />
          <FormField
            label="Contact email"
            type="email"
            autoComplete="email"
            error={errors.email?.message}
            {...form.register("email")}
          />
          <FormField
            label="Contact phone"
            type="tel"
            autoComplete="tel"
            error={errors.phone?.message}
            {...form.register("phone")}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Address line 1"
            autoComplete="address-line1"
            {...form.register("line1")}
          />
          <FormField
            label="Address line 2"
            autoComplete="address-line2"
            {...form.register("line2")}
          />
          <FormField label="City" autoComplete="address-level2" {...form.register("city")} />
          <FormField label="State" autoComplete="address-level1" {...form.register("state")} />
          <FormField
            label="PIN code"
            autoComplete="postal-code"
            inputMode="numeric"
            {...form.register("pincode")}
          />
        </div>
        <p className="text-sm text-muted-foreground">
          GSTIN is set per branch, since each state registration is separate.
        </p>
        {!disabled && (
          <div>
            <Button type="submit" disabled={pending || !isDirty}>
              {pending ? "Saving…" : "Save profile"}
            </Button>
          </div>
        )}
      </fieldset>
    </form>
  );
}
