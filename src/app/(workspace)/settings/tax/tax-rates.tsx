"use client";

import { Percent } from "lucide-react";
import { useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  TAX_RATE_KINDS,
  TAX_RATE_KIND_LABELS,
  describeTaxRate,
  type TaxRateKind,
} from "@/modules/core";
import type { TaxRate } from "@/modules/core/server";

import { addStandardRatesAction, createTaxRateAction, setTaxRateActiveAction } from "./actions";

interface RateValues {
  name: string;
  kind: TaxRateKind;
  rate: string;
  cessRate: string;
}

const KIND_OPTIONS = TAX_RATE_KINDS.map((k) => ({ value: k, label: TAX_RATE_KIND_LABELS[k] }));

function AddRate() {
  const [pending, startTransition] = useTransition();
  const form = useForm<RateValues>({
    defaultValues: { name: "", kind: "taxable", rate: "", cessRate: "" },
  });
  const kind = useWatch({ control: form.control, name: "kind" });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const taxable = values.kind === "taxable";
      const result = await createTaxRateAction({
        name: values.name,
        kind: values.kind,
        rate: taxable ? values.rate : 0,
        cessRate: taxable ? values.cessRate || 0 : 0,
      });
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      toast.success(`${values.name.trim()} added.`);
      form.reset();
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <FormError message={errors.root?.server?.message} />
      <div className="grid gap-3 sm:grid-cols-4">
        <FormField
          label="Name"
          placeholder="GST 18%"
          error={errors.name?.message}
          {...form.register("name")}
        />
        <SelectField
          label="Kind"
          options={KIND_OPTIONS}
          error={errors.kind?.message}
          {...form.register("kind")}
        />
        {kind === "taxable" && (
          <>
            <FormField
              label="GST %"
              inputMode="decimal"
              placeholder="18"
              error={errors.rate?.message}
              {...form.register("rate")}
            />
            <FormField
              label="Cess % (optional)"
              inputMode="decimal"
              placeholder="0"
              error={errors.cessRate?.message}
              {...form.register("cessRate")}
            />
          </>
        )}
      </div>
      <div>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Adding…" : "Add rate"}
        </Button>
      </div>
    </form>
  );
}

function RateRow({ rate, canEdit }: { rate: TaxRate; canEdit: boolean }) {
  const [pending, startTransition] = useTransition();
  const toggle = () =>
    startTransition(async () => {
      const result = await setTaxRateActiveAction(rate.id, !rate.isActive);
      if (!result.ok) toast.error(result.error.message);
      else
        toast.success(
          rate.isActive ? `${rate.name} deactivated.` : `${rate.name} is active again.`,
        );
    });
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <span className="flex-1 font-medium">
        {rate.name}
        {!rate.isActive && (
          <StatusBadge tone="neutral" className="ml-2">
            Inactive
          </StatusBadge>
        )}
      </span>
      <span className="text-sm text-muted-foreground">{describeTaxRate(rate)}</span>
      {canEdit && (
        <Button size="sm" variant="outline" disabled={pending} onClick={toggle}>
          {rate.isActive ? "Deactivate" : "Reactivate"}
        </Button>
      )}
    </li>
  );
}

export function TaxRates({ rates, canEdit }: { rates: TaxRate[]; canEdit: boolean }) {
  const [pending, startTransition] = useTransition();
  const addStandard = () =>
    startTransition(async () => {
      const result = await addStandardRatesAction();
      if (!result.ok) toast.error(result.error.message);
      else
        toast.success(
          result.data.added ? `${result.data.added} rates added.` : "You already have them.",
        );
    });

  return (
    <div className="flex flex-col gap-4">
      {rates.length === 0 ? (
        <EmptyState
          icon={Percent}
          action={
            canEdit && (
              <Button size="sm" variant="outline" disabled={pending} onClick={addStandard}>
                Add the standard GST rates
              </Button>
            )
          }
        >
          No tax rates yet. Start with the standard GST rates (5%, 18%, 40%, nil rated and exempt),
          or add your own.
        </EmptyState>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {rates.map((r) => (
            <RateRow key={r.id} rate={r} canEdit={canEdit} />
          ))}
        </ul>
      )}
      {canEdit && <AddRate />}
      <p className="text-xs text-muted-foreground">
        A rate&apos;s percentage can&apos;t be changed once it exists: when GST changes, add the new
        rate, move your services to it and deactivate the old one. Past invoices keep the rate they
        were charged at.
      </p>
    </div>
  );
}
