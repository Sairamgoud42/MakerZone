"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTransition } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import {
  initialSettingsSchema,
  SLOT_INTERVALS,
  type InitialSettingsInput,
} from "@/modules/tenants";

import { saveSettingsAction } from "../actions";

// A short list keeps the server and browser renders identical; the current value is always included.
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
const CURRENCIES = ["INR", "AED", "USD", "GBP", "EUR", "SGD", "NPR", "LKR", "BDT", "AUD"];

const withCurrent = (list: string[], current: string) =>
  list.includes(current) ? list : [current, ...list];

type Values = z.input<typeof initialSettingsSchema>;

export function SettingsForm({
  initial,
  showBookingRules,
}: {
  initial: InitialSettingsInput;
  showBookingRules: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const form = useForm<Values, unknown, InitialSettingsInput>({
    resolver: zodResolver(initialSettingsSchema),
    defaultValues: initial,
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await saveSettingsAction(values);
      if (!result.ok) applyActionError(form, result.error);
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <FormError message={errors.root?.server?.message} />

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">Region</legend>
        <SelectField
          label="Time zone"
          options={withCurrent(TIMEZONES, initial.timezone).map((tz) => ({
            value: tz,
            label: tz.replace("_", " "),
          }))}
          {...form.register("timezone")}
        />
        <SelectField
          label="Currency"
          options={withCurrent(CURRENCIES, initial.currency).map((code) => ({
            value: code,
            label: code,
          }))}
          {...form.register("currency")}
        />
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">Tax and invoices</legend>
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium" id="tax-mode-label">
            Your prices
          </span>
          <div role="radiogroup" aria-labelledby="tax-mode-label" className="flex flex-col gap-2">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                value="exclusive"
                className="size-4 accent-primary"
                {...form.register("taxMode")}
              />
              Exclude GST (tax is added on the invoice)
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                value="inclusive"
                className="size-4 accent-primary"
                {...form.register("taxMode")}
              />
              Include GST
            </label>
          </div>
        </div>
        <FormField
          label="Invoice number prefix"
          hint="Invoices are numbered like INV-0001."
          error={errors.invoicePrefix?.message}
          {...form.register("invoicePrefix")}
        />
      </fieldset>

      {showBookingRules && (
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-medium">Online bookings</legend>
          <SelectField
            label="Time slots every"
            options={SLOT_INTERVALS.map((minutes) => ({
              value: minutes,
              label: `${minutes} minutes`,
            }))}
            {...form.register("slotIntervalMinutes")}
          />
          <FormField
            label="Minimum notice (minutes)"
            type="number"
            min={0}
            error={errors.minNoticeMinutes?.message}
            {...form.register("minNoticeMinutes")}
          />
          <FormField
            label="Book up to (days ahead)"
            type="number"
            min={1}
            error={errors.maxAdvanceDays?.message}
            {...form.register("maxAdvanceDays")}
          />
          <FormField
            label="Free cancellation until (hours before)"
            type="number"
            min={0}
            error={errors.cancellationNoticeHours?.message}
            {...form.register("cancellationNoticeHours")}
          />
        </fieldset>
      )}

      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save and continue"}
        </Button>
      </div>
    </form>
  );
}
