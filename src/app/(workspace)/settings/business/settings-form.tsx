"use client";

import { useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { DATE_FORMATS, LOCALES, SLOT_INTERVALS } from "@/modules/tenants";
import type { BusinessSettings } from "@/modules/tenants/server";

import { saveSettingsAction } from "./actions";

type Settings = BusinessSettings["settings"];

interface SettingsValues {
  timezone: string;
  currency: string;
  locale: string;
  dateFormat: string;
  firstDayOfWeek: string;
  fyStartMonth: string;
  taxMode: "exclusive" | "inclusive";
  invoicePrefix: string;
  invoiceResetYearly: boolean;
  slotIntervalMinutes: string;
  minNoticeMinutes: string;
  maxAdvanceDays: string;
  cancellationNoticeHours: string;
}

// Short fixed lists keep the server and browser renders identical; the current value is always included.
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
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const options = (values: string[], current: string) =>
  (values.includes(current) ? values : [current, ...values]).map((v) => ({
    value: v,
    label: v.replace("_", " "),
  }));

const text = (value: number | null, fallback: number) => String(value ?? fallback);

export function SettingsForm({
  settings,
  disabled,
  showBookingRules,
}: {
  settings: Settings;
  disabled: boolean;
  showBookingRules: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const form = useForm<SettingsValues>({
    defaultValues: {
      timezone: settings.timezone,
      currency: settings.currency,
      locale: settings.locale,
      dateFormat: settings.dateFormat,
      firstDayOfWeek: String(settings.firstDayOfWeek),
      fyStartMonth: String(settings.fyStartMonth),
      taxMode: settings.taxMode,
      invoicePrefix: settings.invoicePrefix ?? "INV",
      invoiceResetYearly: settings.invoiceResetYearly,
      slotIntervalMinutes: text(settings.slotIntervalMinutes, 30),
      minNoticeMinutes: text(settings.minNoticeMinutes, 60),
      maxAdvanceDays: text(settings.maxAdvanceDays, 60),
      cancellationNoticeHours: text(settings.cancellationNoticeHours, 24),
    },
  });
  const { errors, isDirty } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const {
        slotIntervalMinutes,
        minNoticeMinutes,
        maxAdvanceDays,
        cancellationNoticeHours,
        ...rest
      } = values;
      const result = await saveSettingsAction({
        ...rest,
        ...(showBookingRules
          ? { slotIntervalMinutes, minNoticeMinutes, maxAdvanceDays, cancellationNoticeHours }
          : {}),
      });
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      toast.success("Settings saved.");
      form.reset(values);
    }),
  );

  const localeOptions = LOCALES.some((l) => l.code === settings.locale)
    ? LOCALES.map((l) => ({ value: l.code, label: l.label }))
    : [
        { value: settings.locale, label: settings.locale },
        ...LOCALES.map((l) => ({ value: l.code, label: l.label })),
      ];

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <FormError message={errors.root?.server?.message} />
      <fieldset disabled={disabled || pending} className="flex flex-col gap-6">
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-medium">Region and formats</legend>
          <SelectField
            label="Time zone"
            options={options(TIMEZONES, settings.timezone)}
            error={errors.timezone?.message}
            {...form.register("timezone")}
          />
          <SelectField
            label="Currency"
            options={options(CURRENCIES, settings.currency)}
            error={errors.currency?.message}
            {...form.register("currency")}
          />
          <SelectField
            label="Language"
            options={localeOptions}
            error={errors.locale?.message}
            {...form.register("locale")}
          />
          <SelectField
            label="Date format"
            options={DATE_FORMATS.map((f) => ({ value: f, label: f }))}
            error={errors.dateFormat?.message}
            {...form.register("dateFormat")}
          />
          <SelectField
            label="Week starts on"
            options={DAYS.map((label, value) => ({ value: String(value), label }))}
            error={errors.firstDayOfWeek?.message}
            {...form.register("firstDayOfWeek")}
          />
          <SelectField
            label="Financial year starts in"
            hint="April for Indian businesses."
            options={MONTHS.map((label, index) => ({ value: String(index + 1), label }))}
            error={errors.fyStartMonth?.message}
            {...form.register("fyStartMonth")}
          />
        </fieldset>

        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-medium">Tax and invoices</legend>
          <SelectField
            label="Your prices"
            options={[
              { value: "exclusive", label: "Exclude GST (added on the invoice)" },
              { value: "inclusive", label: "Include GST" },
            ]}
            error={errors.taxMode?.message}
            {...form.register("taxMode")}
          />
          <FormField
            label="Invoice number prefix"
            hint="The starting point for each branch's numbering (Settings → Numbering), e.g. INV/26-27/0001."
            error={errors.invoicePrefix?.message}
            {...form.register("invoicePrefix")}
          />
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              {...form.register("invoiceResetYearly")}
            />
            <span>
              Start invoice numbers again each financial year
              <span className="block text-muted-foreground">
                The default for new branches. GST requires numbers to be unique within a financial
                year.
              </span>
            </span>
          </label>
        </fieldset>

        {showBookingRules && (
          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-medium">Online bookings</legend>
            <SelectField
              label="Time slots every"
              options={SLOT_INTERVALS.map((m) => ({ value: String(m), label: `${m} minutes` }))}
              error={errors.slotIntervalMinutes?.message}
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

        {!disabled && (
          <div>
            <Button type="submit" disabled={pending || !isDirty}>
              {pending ? "Saving…" : "Save settings"}
            </Button>
          </div>
        )}
      </fieldset>
    </form>
  );
}
