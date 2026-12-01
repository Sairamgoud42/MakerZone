"use client";

import { useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WEEKDAYS, type Weekday, type WorkingHours } from "@/modules/tenants";
import type { Branch } from "@/modules/tenants/server";

import { saveBranchAction } from "../actions";

const DAY_LABEL: Record<Weekday, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

interface DayHours {
  open: boolean;
  from: string;
  to: string;
}

interface BranchFormValues {
  name: string;
  phone: string;
  gstin: string;
  line1: string;
  city: string;
  pincode: string;
  days: Record<Weekday, DayHours>;
}

/** New businesses: Monday–Saturday, 10:00–19:00. The wizard edits one shift a day. */
function initialDays(hours: WorkingHours): Record<Weekday, DayHours> {
  const configured = Object.keys(hours).length > 0;
  return Object.fromEntries(
    WEEKDAYS.map((day) => {
      const first = hours[day]?.[0];
      if (configured) {
        return [
          day,
          { open: Boolean(first), from: first?.open ?? "10:00", to: first?.close ?? "19:00" },
        ];
      }
      return [day, { open: day !== "sun", from: "10:00", to: "19:00" }];
    }),
  ) as Record<Weekday, DayHours>;
}

function toWorkingHours(days: Record<Weekday, DayHours>): WorkingHours {
  return Object.fromEntries(
    WEEKDAYS.map((day) => [
      day,
      days[day].open ? [{ open: days[day].from, close: days[day].to }] : [],
    ]),
  );
}

export function BranchForm({ branch }: { branch: Branch }) {
  const [pending, startTransition] = useTransition();
  const form = useForm<BranchFormValues>({
    defaultValues: {
      name: branch.name,
      phone: branch.phone ?? "",
      gstin: branch.gstin ?? "",
      line1: branch.address.line1 ?? "",
      city: branch.address.city ?? "",
      pincode: branch.address.pincode ?? "",
      days: initialDays(branch.workingHours),
    },
  });
  const { errors } = form.formState;
  const days = useWatch({ control: form.control, name: "days" });

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const address = Object.fromEntries(
        Object.entries({ line1: values.line1, city: values.city, pincode: values.pincode })
          .map(([key, value]) => [key, value.trim()])
          .filter(([, value]) => value !== ""),
      );
      const result = await saveBranchAction(branch.id, {
        name: values.name,
        phone: values.phone,
        gstin: values.gstin,
        address,
        workingHours: toWorkingHours(values.days),
      });
      if (!result.ok) applyActionError(form, result.error);
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message} />
      <FormField label="Branch name" error={errors.name?.message} {...form.register("name")} />
      <FormField
        label="Address"
        autoComplete="address-line1"
        error={errors.line1?.message}
        {...form.register("line1")}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="City"
          autoComplete="address-level2"
          error={errors.city?.message}
          {...form.register("city")}
        />
        <FormField
          label="PIN code"
          autoComplete="postal-code"
          inputMode="numeric"
          error={errors.pincode?.message}
          {...form.register("pincode")}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Phone"
          type="tel"
          autoComplete="tel"
          error={errors.phone?.message}
          {...form.register("phone")}
        />
        <FormField
          label="GSTIN (optional)"
          hint="Printed on this branch's invoices."
          error={errors.gstin?.message}
          {...form.register("gstin")}
        />
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Opening hours</legend>
        {WEEKDAYS.map((day) => (
          <div key={day} className="flex flex-wrap items-center gap-3">
            <label className="flex w-32 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                {...form.register(`days.${day}.open`)}
              />
              {DAY_LABEL[day]}
            </label>
            {days[day].open ? (
              <>
                <Input
                  type="time"
                  aria-label={`${DAY_LABEL[day]} opens`}
                  className="w-32"
                  {...form.register(`days.${day}.from`)}
                />
                <span className="text-sm text-muted-foreground">to</span>
                <Input
                  type="time"
                  aria-label={`${DAY_LABEL[day]} closes`}
                  className="w-32"
                  {...form.register(`days.${day}.to`)}
                />
              </>
            ) : (
              <span className="text-sm text-muted-foreground">Closed</span>
            )}
          </div>
        ))}
      </fieldset>

      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save and continue"}
        </Button>
      </div>
    </form>
  );
}
