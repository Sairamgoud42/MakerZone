"use client";

import { useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import type { TaxSettings } from "@/modules/core/server";

import { saveTaxSettingsAction } from "./actions";

const MODE_OPTIONS = [
  { value: "exclusive", label: "Prices exclude tax (tax is added at billing)" },
  { value: "inclusive", label: "Prices include tax (tax is part of the price)" },
];

export function TaxSettingsForm({
  settings,
  disabled,
}: {
  settings: TaxSettings;
  disabled: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const form = useForm<TaxSettings>({ defaultValues: settings });
  const { errors, isDirty } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await saveTaxSettingsAction(values);
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      toast.success("Tax settings saved.");
      form.reset(values);
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message} />
      <fieldset disabled={disabled || pending} className="flex flex-col gap-4">
        <SelectField
          label="Your prices"
          hint="The default for every service; a service can say otherwise."
          options={MODE_OPTIONS}
          error={errors.taxMode?.message}
          {...form.register("taxMode")}
        />
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Rounding tax</legend>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              value="line"
              className="mt-0.5 size-4 accent-primary"
              {...form.register("taxRounding")}
            />
            <span>
              Per line
              <span className="block text-muted-foreground">
                Each item&apos;s tax is rounded to the paisa.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              value="invoice"
              className="mt-0.5 size-4 accent-primary"
              {...form.register("taxRounding")}
            />
            <span>
              Per invoice
              <span className="block text-muted-foreground">
                Tax is rounded once per rate on the invoice, then shared out across the items.
              </span>
            </span>
          </label>
        </fieldset>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            {...form.register("roundOffTotal")}
          />
          <span>
            Round the total to the nearest rupee
            <span className="block text-muted-foreground">
              The difference shows as a round-off line.
            </span>
          </span>
        </label>
        {!disabled && (
          <div>
            <Button type="submit" disabled={pending || !isDirty}>
              {pending ? "Saving…" : "Save tax settings"}
            </Button>
          </div>
        )}
      </fieldset>
    </form>
  );
}
