"use client";

import { useTransition } from "react";
import { useFieldArray, useForm, type UseFormReturn } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { Service, ServiceCategory } from "@/modules/core/server";

import { createServiceAction, updateServiceAction, updateServiceBranchesAction } from "./actions";

export interface BranchOption {
  id: string;
  name: string;
}

interface BranchRow {
  branchId: string;
  name: string;
  isOffered: boolean;
  price: string;
}

interface ServiceValues {
  name: string;
  categoryId: string;
  durationMin: string;
  price: string;
  bufferBeforeMin: string;
  bufferAfterMin: string;
  description: string;
  sacCode: string;
  isOnlineBookable: boolean;
  taxRateId: string;
  priceIncludesTax: "" | "yes" | "no";
  branches: BranchRow[];
}

const TEXTAREA =
  "rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive dark:bg-input/30";

function branchRows(service: Service | null, branches: BranchOption[]): BranchRow[] {
  return branches.map((b) => {
    const exception = service?.branches.find((e) => e.branchId === b.id);
    return {
      branchId: b.id,
      name: b.name,
      isOffered: exception?.isOffered ?? true,
      price: exception?.price != null ? String(exception.price) : "",
    };
  });
}

const toBranchInput = (rows: BranchRow[]) =>
  rows.map(({ branchId, isOffered, price }) => ({ branchId, isOffered, price }));

/** Offered / price per branch. Shared by the full form and the branch-only form. */
function BranchTable({
  form,
  currencySymbol,
}: {
  form: UseFormReturn<ServiceValues>;
  currencySymbol: string;
}) {
  const { fields } = useFieldArray({ control: form.control, name: "branches" });
  if (fields.length === 0) return null;
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">Branches</legend>
      <p className="text-sm text-muted-foreground">
        Leave the price empty to use the standard price at that branch.
      </p>
      <div className="flex flex-col divide-y rounded-lg border">
        {fields.map((field, index) => (
          <div key={field.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
            <label className="flex min-w-40 flex-1 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                {...form.register(`branches.${index}.isOffered`)}
              />
              {field.name}
            </label>
            <div className="flex items-center gap-1 text-sm">
              <span className="text-muted-foreground">{currencySymbol}</span>
              <input
                inputMode="decimal"
                placeholder="Standard"
                aria-label={`Price at ${field.name}`}
                className="h-8 w-28 rounded-md border border-input bg-transparent px-2 text-sm"
                {...form.register(`branches.${index}.price`)}
              />
            </div>
          </div>
        ))}
      </div>
      {form.formState.errors.branches && (
        <p role="alert" className="text-sm text-destructive">
          {form.formState.errors.branches.message ?? "Check the branch prices."}
        </p>
      )}
    </fieldset>
  );
}

/**
 * Add (service = null) or edit a service. `mode`:
 *   full         the whole catalogue entry (members with all branches)
 *   branchesOnly availability and price at the editor's own branches
 *   readOnly     view only
 */
export function ServiceForm({
  service,
  categories,
  branches,
  taxRates,
  pricesIncludeTax,
  currencySymbol,
  mode,
}: {
  service: Service | null;
  categories: ServiceCategory[];
  /** Branches shown in the branch table (all for full mode, own for branchesOnly). */
  branches: BranchOption[];
  /** Active tax rates (plus the service's current one), labelled. */
  taxRates: { id: string; label: string }[];
  /** The business default, for the "Business default" option's label. */
  pricesIncludeTax: boolean;
  currencySymbol: string;
  mode: "full" | "branchesOnly" | "readOnly";
}) {
  const [pending, startTransition] = useTransition();
  const form = useForm<ServiceValues>({
    defaultValues: {
      name: service?.name ?? "",
      categoryId: service?.categoryId ?? "",
      durationMin: service ? String(service.durationMin) : "30",
      price: service ? String(service.price) : "",
      bufferBeforeMin: String(service?.bufferBeforeMin ?? 0),
      bufferAfterMin: String(service?.bufferAfterMin ?? 0),
      description: service?.description ?? "",
      sacCode: service?.sacCode ?? "",
      isOnlineBookable: service?.isOnlineBookable ?? true,
      taxRateId: service?.taxRateId ?? "",
      priceIncludesTax:
        service?.priceIncludesTax == null ? "" : service.priceIncludesTax ? "yes" : "no",
      branches: branchRows(service, branches),
    },
  });
  const { errors, isDirty } = form.formState;
  const catalogDisabled = mode !== "full";

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const { branches: rows, priceIncludesTax, ...rest } = values;
      const fields = {
        ...rest,
        priceIncludesTax: priceIncludesTax === "" ? null : priceIncludesTax === "yes",
      };
      const result =
        mode === "branchesOnly" && service
          ? await updateServiceBranchesAction(service.id, toBranchInput(rows))
          : service
            ? await updateServiceAction(service.id, { ...fields, branches: toBranchInput(rows) })
            : await createServiceAction({ ...fields, branches: toBranchInput(rows) });
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      toast.success("Service saved.");
      form.reset(values);
    }),
  );

  const categoryOptions = [
    { value: "", label: "No category" },
    ...categories.map((c) => ({ value: c.id, label: c.name })),
  ];

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message} />
      <fieldset disabled={mode === "readOnly" || pending} className="flex flex-col gap-4">
        <fieldset disabled={catalogDisabled} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Name" error={errors.name?.message} {...form.register("name")} />
            <SelectField
              label="Category"
              options={categoryOptions}
              error={errors.categoryId?.message}
              {...form.register("categoryId")}
            />
            <FormField
              label="Duration (minutes)"
              inputMode="numeric"
              error={errors.durationMin?.message}
              {...form.register("durationMin")}
            />
            <FormField
              label={`Price (${currencySymbol})`}
              inputMode="decimal"
              hint="The standard price."
              error={errors.price?.message}
              {...form.register("price")}
            />
            <SelectField
              label="Tax rate"
              hint={taxRates.length === 0 ? "Add tax rates under Settings → Tax." : undefined}
              options={[
                { value: "", label: "No tax" },
                ...taxRates.map((r) => ({ value: r.id, label: r.label })),
              ]}
              error={errors.taxRateId?.message}
              {...form.register("taxRateId")}
            />
            <SelectField
              label="The price"
              options={[
                {
                  value: "",
                  label: `Business default (${pricesIncludeTax ? "includes" : "excludes"} tax)`,
                },
                { value: "yes", label: "Includes tax" },
                { value: "no", label: "Excludes tax" },
              ]}
              error={errors.priceIncludesTax?.message}
              {...form.register("priceIncludesTax")}
            />
            <FormField
              label="Time before (minutes)"
              inputMode="numeric"
              hint="Kept free for preparation."
              error={errors.bufferBeforeMin?.message}
              {...form.register("bufferBeforeMin")}
            />
            <FormField
              label="Time after (minutes)"
              inputMode="numeric"
              hint="Kept free for cleaning up."
              error={errors.bufferAfterMin?.message}
              {...form.register("bufferAfterMin")}
            />
            <FormField
              label="SAC code (optional)"
              inputMode="numeric"
              hint="Printed on GST invoices, e.g. 999721 for beauty services."
              error={errors.sacCode?.message}
              {...form.register("sacCode")}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="service-description">Description (optional)</Label>
            <textarea
              id="service-description"
              rows={3}
              className={TEXTAREA}
              aria-invalid={errors.description ? true : undefined}
              {...form.register("description")}
            />
            {errors.description && (
              <p className="text-sm text-destructive">{errors.description.message}</p>
            )}
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              {...form.register("isOnlineBookable")}
            />
            <span>
              Customers can book it online
              <span className="block text-muted-foreground">
                Turn off for services you only book at the counter.
              </span>
            </span>
          </label>
        </fieldset>

        <BranchTable form={form} currencySymbol={currencySymbol} />

        {mode !== "readOnly" && (
          <div>
            <Button type="submit" disabled={pending || (service !== null && !isDirty)}>
              {pending ? "Saving…" : service ? "Save changes" : "Add service"}
            </Button>
          </div>
        )}
      </fieldset>
    </form>
  );
}
