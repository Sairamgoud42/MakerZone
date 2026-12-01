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
import {
  initialSettingsSchema,
  SLOT_INTERVALS,
  type InitialSettingsInput,
} from "@/modules/tenants";

import { saveSettingsAction } from "../actions";

const SELECT =
  "h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30";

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
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="timezone">Time zone</Label>
          <select id="timezone" className={SELECT} {...form.register("timezone")}>
            {withCurrent(TIMEZONES, initial.timezone).map((tz) => (
              <option key={tz} value={tz}>
                {tz.replace("_", " ")}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="currency">Currency</Label>
          <select id="currency" className={SELECT} {...form.register("currency")}>
            {withCurrent(CURRENCIES, initial.currency).map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </div>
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
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="slotIntervalMinutes">Time slots every</Label>
            <select
              id="slotIntervalMinutes"
              className={SELECT}
              {...form.register("slotIntervalMinutes")}
            >
              {SLOT_INTERVALS.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes} minutes
                </option>
              ))}
            </select>
          </div>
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
