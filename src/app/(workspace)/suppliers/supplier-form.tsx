"use client";

import { useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { GST_STATES } from "@/modules/core";
import { formatPhone } from "@/modules/customers";
import type { Supplier } from "@/modules/inventory/server";

import { createSupplierAction, updateSupplierAction } from "./actions";

interface SupplierValues {
  name: string;
  code: string;
  contactPerson: string;
  phone: string;
  email: string;
  gstin: string;
  stateCode: string;
  paymentTermsDays: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  pincode: string;
  notes: string;
  isActive: boolean;
}

const STATE_OPTIONS = [
  { value: "", label: "Not set (the GSTIN's, if given)" },
  ...GST_STATES.map((s) => ({ value: s.code, label: `${s.code} · ${s.name}` })),
];

/** Add (supplier = null) or edit a supplier. Someone else's details: no autofill. */
export function SupplierForm({
  supplier,
  readOnly = false,
}: {
  supplier: Supplier | null;
  readOnly?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const form = useForm<SupplierValues>({
    defaultValues: {
      name: supplier?.name ?? "",
      code: supplier?.code ?? "",
      contactPerson: supplier?.contactPerson ?? "",
      phone: formatPhone(supplier?.phone),
      email: supplier?.email ?? "",
      gstin: supplier?.gstin ?? "",
      stateCode: supplier?.stateCode ?? "",
      paymentTermsDays:
        supplier?.paymentTermsDays === null || supplier?.paymentTermsDays === undefined
          ? ""
          : String(supplier.paymentTermsDays),
      line1: supplier?.address.line1 ?? "",
      line2: supplier?.address.line2 ?? "",
      city: supplier?.address.city ?? "",
      state: supplier?.address.state ?? "",
      pincode: supplier?.address.pincode ?? "",
      notes: supplier?.notes ?? "",
      isActive: supplier?.isActive ?? true,
    },
  });
  const { errors, isDirty } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const { line1, line2, city, state, pincode, ...fields } = values;
      const payload = {
        ...fields,
        // Keep a country set elsewhere (the form does not edit it).
        address: { ...(supplier?.address ?? {}), line1, line2, city, state, pincode },
      };
      const result = supplier
        ? await updateSupplierAction(supplier.id, payload)
        : await createSupplierAction(payload);
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      // Adding redirects to the new supplier; only an edit gets here.
      toast.success("Supplier saved.");
      form.reset(values);
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate autoComplete="off" className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message} />
      <fieldset disabled={readOnly || pending} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Name"
            autoComplete="off"
            error={errors.name?.message}
            {...form.register("name")}
          />
          <FormField
            label={supplier ? "Code" : "Code (optional)"}
            autoComplete="off"
            hint={supplier ? "Your short reference." : "Left empty: the next free SUP-1, SUP-2, …"}
            error={errors.code?.message}
            {...form.register("code")}
          />
          <FormField
            label="Contact person (optional)"
            autoComplete="off"
            error={errors.contactPerson?.message}
            {...form.register("contactPerson")}
          />
          <FormField
            label="Phone (optional)"
            type="tel"
            autoComplete="off"
            hint="10-digit numbers are taken as Indian (+91)."
            error={errors.phone?.message}
            {...form.register("phone")}
          />
          <FormField
            label="Email (optional)"
            type="email"
            autoComplete="off"
            error={errors.email?.message}
            {...form.register("email")}
          />
          <FormField
            label="Payment terms in days (optional)"
            inputMode="numeric"
            autoComplete="off"
            hint="Days to pay a bill: 0 is on receipt."
            error={errors.paymentTermsDays?.message}
            {...form.register("paymentTermsDays")}
          />
          <FormField
            label="GSTIN (optional)"
            autoComplete="off"
            hint="15 characters. Decides IGST or CGST + SGST on their bills."
            error={errors.gstin?.message}
            {...form.register("gstin")}
          />
          <SelectField
            label="GST state"
            options={STATE_OPTIONS}
            error={errors.stateCode?.message}
            {...form.register("stateCode")}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Address line 1"
            autoComplete="off"
            error={errors.line1?.message}
            {...form.register("line1")}
          />
          <FormField label="Address line 2" autoComplete="off" {...form.register("line2")} />
          <FormField label="City" autoComplete="off" {...form.register("city")} />
          <FormField label="State" autoComplete="off" {...form.register("state")} />
          <FormField
            label="PIN code"
            autoComplete="off"
            inputMode="numeric"
            {...form.register("pincode")}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="supplier-notes">Notes (optional)</Label>
          <Textarea
            id="supplier-notes"
            rows={3}
            aria-invalid={errors.notes ? true : undefined}
            aria-describedby="supplier-notes-message"
            {...form.register("notes")}
          />
          <p
            id="supplier-notes-message"
            className={errors.notes ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
          >
            {errors.notes?.message ??
              "Delivery days, minimum order, bank details or anything else."}
          </p>
        </div>

        {supplier && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              {...form.register("isActive")}
            />
            <span>
              Active
              <span className="block text-muted-foreground">
                Inactive suppliers keep their history but aren&apos;t offered for new purchases.
              </span>
            </span>
          </label>
        )}

        {!readOnly && (
          <div>
            <Button type="submit" disabled={pending || (supplier !== null && !isDirty)}>
              {pending ? "Saving…" : supplier ? "Save changes" : "Add supplier"}
            </Button>
          </div>
        )}
      </fieldset>
    </form>
  );
}
