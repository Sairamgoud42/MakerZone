"use client";

import { useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";

import {
  WorkingHoursFields,
  toWeekHours,
  toWorkingHours,
  type WeekHours,
} from "@/app/_components/working-hours-fields";
import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import type { Branch } from "@/modules/tenants/server";

import { createBranchAction, updateBranchAction } from "./actions";

interface BranchValues {
  name: string;
  code: string;
  phone: string;
  email: string;
  gstin: string;
  timezone: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  pincode: string;
  days: WeekHours;
}

const TIMEZONES = [
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Kathmandu",
  "Asia/Dhaka",
  "Asia/Colombo",
  "Europe/London",
  "America/New_York",
  "Australia/Sydney",
];

const ADDRESS_KEYS = ["line1", "line2", "city", "state", "pincode"] as const;

export function BranchForm({
  branch,
  businessTimezone,
  disabled = false,
}: {
  /** null: a new branch. */
  branch: Branch | null;
  businessTimezone: string;
  disabled?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const form = useForm<BranchValues>({
    defaultValues: {
      name: branch?.name ?? "",
      code: branch?.code ?? "",
      phone: branch?.phone ?? "",
      email: branch?.email ?? "",
      gstin: branch?.gstin ?? "",
      timezone: branch?.timezone ?? "",
      line1: branch?.address.line1 ?? "",
      line2: branch?.address.line2 ?? "",
      city: branch?.address.city ?? "",
      state: branch?.address.state ?? "",
      pincode: branch?.address.pincode ?? "",
      days: toWeekHours(branch?.workingHours ?? {}),
    },
  });
  const { errors, isDirty } = form.formState;

  const timezones = [
    { value: "", label: `Same as the business (${businessTimezone.replace("_", " ")})` },
    ...(branch?.timezone && !TIMEZONES.includes(branch.timezone) ? [branch.timezone] : [])
      .concat(TIMEZONES)
      .map((tz) => ({ value: tz, label: tz.replace("_", " ") })),
  ];

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      // Keep address keys this form does not edit (e.g. country); drop blanks.
      const address = Object.fromEntries(
        Object.entries({
          ...branch?.address,
          ...Object.fromEntries(ADDRESS_KEYS.map((key) => [key, values[key]])),
        })
          .map(([key, value]) => [key, value.trim()])
          .filter(([, value]) => value !== ""),
      );
      const payload = {
        name: values.name,
        code: values.code,
        phone: values.phone,
        email: values.email,
        gstin: values.gstin,
        // With a GSTIN the state code is taken from it; without one it is cleared.
        ...(values.gstin.trim() ? {} : { stateCode: null }),
        timezone: values.timezone,
        address,
        workingHours: toWorkingHours(values.days, branch?.workingHours),
      };
      const result = branch
        ? await updateBranchAction(branch.id, payload)
        : await createBranchAction(payload);
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      toast.success("Branch saved.");
      form.reset(values);
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <FormError message={errors.root?.server?.message} />
      <fieldset disabled={disabled || pending} className="flex flex-col gap-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Name" error={errors.name?.message} {...form.register("name")} />
          <FormField
            label="Code"
            hint="Short and unique, e.g. MAIN or BLR-1. Used on invoice numbers."
            error={errors.code?.message}
            {...form.register("code")}
          />
          <FormField
            label="Phone"
            type="tel"
            autoComplete="tel"
            error={errors.phone?.message}
            {...form.register("phone")}
          />
          <FormField
            label="Email"
            type="email"
            autoComplete="email"
            error={errors.email?.message}
            {...form.register("email")}
          />
          <FormField
            label="GSTIN (optional)"
            hint="This branch's GST registration; its state code is filled in from it."
            error={errors.gstin?.message}
            {...form.register("gstin")}
          />
          <SelectField
            label="Time zone"
            options={timezones}
            error={errors.timezone?.message}
            {...form.register("timezone")}
          />
        </div>

        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-medium">Address</legend>
          <FormField label="Line 1" autoComplete="address-line1" {...form.register("line1")} />
          <FormField label="Line 2" autoComplete="address-line2" {...form.register("line2")} />
          <FormField label="City" autoComplete="address-level2" {...form.register("city")} />
          <FormField label="State" autoComplete="address-level1" {...form.register("state")} />
          <FormField
            label="PIN code"
            autoComplete="postal-code"
            inputMode="numeric"
            {...form.register("pincode")}
          />
        </fieldset>

        <Controller
          control={form.control}
          name="days"
          render={({ field }) => (
            <WorkingHoursFields value={field.value} onChange={field.onChange} />
          )}
        />

        {!disabled && (
          <div>
            <Button type="submit" disabled={pending || (branch !== null && !isDirty)}>
              {pending ? "Saving…" : branch ? "Save changes" : "Add branch"}
            </Button>
          </div>
        )}
      </fieldset>
    </form>
  );
}
