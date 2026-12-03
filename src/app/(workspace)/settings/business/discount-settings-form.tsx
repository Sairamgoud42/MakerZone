"use client";

import { useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { Button } from "@/components/ui/button";

import { saveDiscountSettingsAction } from "./actions";

/** The share of a bill above which a discount needs a manager's approval. */
export function DiscountSettingsForm({
  limit,
  disabled,
}: {
  limit: number | null;
  disabled: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const form = useForm<{ discountApprovalPercent: string }>({
    defaultValues: { discountApprovalPercent: limit === null ? "" : String(limit) },
  });
  const { errors, isDirty } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await saveDiscountSettingsAction(values);
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      toast.success("Discount settings saved.");
      form.reset(values);
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message} />
      <fieldset disabled={disabled || pending} className="flex flex-col gap-4">
        <FormField
          label="Approve discounts above (%)"
          inputMode="decimal"
          placeholder="No limit"
          hint="A bill discounted by more than this needs an owner, admin or branch manager: they bill it themselves, or give the cashier a one-time approval code from Invoices. Leave empty for no limit."
          error={errors.discountApprovalPercent?.message}
          className="max-w-32"
          {...form.register("discountApprovalPercent")}
        />
        {!disabled && (
          <div>
            <Button type="submit" disabled={pending || !isDirty}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </div>
        )}
      </fieldset>
    </form>
  );
}
