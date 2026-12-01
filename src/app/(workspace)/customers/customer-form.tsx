"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { GENDERS, GENDER_LABELS, formatPhone } from "@/modules/customers";
import type { Customer } from "@/modules/customers/server";

import { createCustomerAction, updateCustomerAction } from "./actions";

interface CustomerValues {
  fullName: string;
  phone: string;
  email: string;
  code: string;
  gender: string;
  dob: string;
  anniversary: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  pincode: string;
  notes: string;
  marketingConsent: boolean;
}

const GENDER_OPTIONS = [
  { value: "", label: "Not given" },
  ...GENDERS.map((g) => ({ value: g, label: GENDER_LABELS[g] })),
];

const TEXTAREA =
  "rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive dark:bg-input/30";

interface Duplicate {
  id: string;
  name: string;
}

function duplicateOf(details: Record<string, unknown> | undefined): Duplicate | null {
  const d = details?.duplicate as Partial<Duplicate> | undefined;
  return d && typeof d.id === "string" && typeof d.name === "string"
    ? { id: d.id, name: d.name }
    : null;
}

/** Add (customer = null) or edit a customer. Staff type in someone else's details: no autofill. */
export function CustomerForm({
  customer,
  disabled = false,
}: {
  customer: Customer | null;
  disabled?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [duplicate, setDuplicate] = useState<Duplicate | null>(null);
  const form = useForm<CustomerValues>({
    defaultValues: {
      fullName: customer?.fullName ?? "",
      phone: formatPhone(customer?.phone),
      email: customer?.email ?? "",
      code: customer?.code ?? "",
      gender: customer?.gender ?? "",
      dob: customer?.dob ?? "",
      anniversary: customer?.anniversary ?? "",
      line1: customer?.address.line1 ?? "",
      line2: customer?.address.line2 ?? "",
      city: customer?.address.city ?? "",
      state: customer?.address.state ?? "",
      pincode: customer?.address.pincode ?? "",
      notes: customer?.notes ?? "",
      marketingConsent: customer?.marketingConsent ?? false,
    },
  });
  const { errors, isDirty } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      setDuplicate(null);
      const { line1, line2, city, state, pincode, ...fields } = values;
      const payload = {
        ...fields,
        // Keep a country set elsewhere (the form does not edit it).
        address: { ...(customer?.address ?? {}), line1, line2, city, state, pincode },
      };
      const result = customer
        ? await updateCustomerAction(customer.id, payload)
        : await createCustomerAction(payload);
      if (!result.ok) {
        setDuplicate(duplicateOf(result.error.details));
        applyActionError(form, result.error);
        return;
      }
      // Creating redirects to the new customer; only an edit gets here.
      toast.success("Customer saved.");
      form.reset(values);
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate autoComplete="off" className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message} />
      {duplicate && (
        <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm">
          This is probably the same person.{" "}
          <Link href={`/customers/${duplicate.id}`} className="font-medium underline">
            Open {duplicate.name}
          </Link>
        </p>
      )}
      <fieldset disabled={disabled || pending} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Name"
            autoComplete="off"
            error={errors.fullName?.message}
            {...form.register("fullName")}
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
            label="Customer code (optional)"
            autoComplete="off"
            hint="Your own reference, e.g. from a previous system."
            error={errors.code?.message}
            {...form.register("code")}
          />
          <SelectField
            label="Gender (optional)"
            options={GENDER_OPTIONS}
            error={errors.gender?.message}
            {...form.register("gender")}
          />
          <div className="grid grid-cols-2 gap-4">
            <FormField
              label="Date of birth"
              type="date"
              error={errors.dob?.message}
              {...form.register("dob")}
            />
            <FormField
              label="Anniversary"
              type="date"
              error={errors.anniversary?.message}
              {...form.register("anniversary")}
            />
          </div>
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
          <Label htmlFor="customer-notes">Notes (optional)</Label>
          <textarea
            id="customer-notes"
            rows={3}
            className={TEXTAREA}
            aria-invalid={errors.notes ? true : undefined}
            aria-describedby="customer-notes-message"
            {...form.register("notes")}
          />
          <p
            id="customer-notes-message"
            className={errors.notes ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
          >
            {errors.notes?.message ?? "Preferences, allergies or anything staff should know."}
          </p>
        </div>

        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            {...form.register("marketingConsent")}
          />
          <span>
            Agreed to receive offers and reminders by SMS, WhatsApp or email.
            <span className="block text-muted-foreground">
              Appointment and invoice messages are sent either way.
            </span>
          </span>
        </label>

        {!disabled && (
          <div>
            <Button type="submit" disabled={pending || (customer !== null && !isDirty)}>
              {pending ? "Saving…" : customer ? "Save changes" : "Add customer"}
            </Button>
          </div>
        )}
      </fieldset>
    </form>
  );
}
