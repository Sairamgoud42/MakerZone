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
import { BLOOD_GROUPS, type Patient } from "@/modules/clinic";
import { GENDERS, GENDER_LABELS, formatPhone } from "@/modules/customers";

import { registerPatientAction, updatePatientAction } from "./actions";

/** Someone new, a customer to register, or a patient to edit. */
export type PatientFormFor =
  { kind: "new" } | { kind: "customer"; id: string } | { kind: "patient"; patient: Patient };

const GENDER_OPTIONS = [
  { value: "", label: "Not given" },
  ...GENDERS.map((g) => ({ value: g, label: GENDER_LABELS[g] })),
];
const BLOOD_GROUP_OPTIONS = [
  { value: "", label: "Not given" },
  ...BLOOD_GROUPS.map((g) => ({ value: g, label: g })),
];

function duplicateOf(details: Record<string, unknown> | undefined) {
  const d = details?.duplicate as { id?: unknown; name?: unknown } | undefined;
  return d && typeof d.id === "string" && typeof d.name === "string"
    ? { id: d.id, name: d.name }
    : null;
}

/** Registration details: administrative only, nothing medical. No autofill: staff type for someone else. */
export function PatientForm({
  target,
  disabled = false,
}: {
  target: PatientFormFor;
  disabled?: boolean;
}) {
  const patient = target.kind === "patient" ? target.patient : null;
  const [pending, startTransition] = useTransition();
  const [duplicate, setDuplicate] = useState<{ id: string; name: string } | null>(null);
  const form = useForm({
    defaultValues: {
      fullName: "",
      phone: "",
      gender: "",
      dob: "",
      patientNumber: patient?.patientNumber ?? "",
      bloodGroup: (patient?.bloodGroup ?? "") as string,
      emergencyContactName: patient?.emergencyContactName ?? "",
      emergencyContactPhone: formatPhone(patient?.emergencyContactPhone),
      emergencyContactRelation: patient?.emergencyContactRelation ?? "",
    },
  });
  const { errors, isDirty } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      setDuplicate(null);
      const { fullName, phone, gender, dob, ...details } = values;
      const result = patient
        ? await updatePatientAction(patient.customerId, details)
        : await registerPatientAction(
            target.kind === "customer"
              ? { customerId: target.id, ...details }
              : { customer: { fullName, phone, gender, dob }, ...details },
          );
      if (!result.ok) {
        setDuplicate(duplicateOf(result.error.details));
        applyActionError(form, {
          ...result.error,
          // The form shows the new customer's fields among the rest.
          issues: result.error.issues?.map((i) => ({
            ...i,
            path: i.path.replace(/^customer\./, ""),
          })),
        });
        return;
      }
      // Registering redirects to the patient; only an edit gets here.
      toast.success("Patient saved.");
      form.reset(values);
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate autoComplete="off" className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message} />
      {duplicate && (
        <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm">
          This is probably the same person.{" "}
          <Link href={`/patients/new?customer=${duplicate.id}`} className="font-medium underline">
            Register {duplicate.name}
          </Link>
        </p>
      )}
      <fieldset disabled={disabled || pending} className="flex flex-col gap-4">
        {target.kind === "new" && (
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
              hint="For a child using a parent's number, leave this blank and add the parent as the emergency contact."
              error={errors.phone?.message}
              {...form.register("phone")}
            />
            <SelectField
              label="Gender (optional)"
              options={GENDER_OPTIONS}
              error={errors.gender?.message}
              {...form.register("gender")}
            />
            <FormField
              label="Date of birth (optional)"
              type="date"
              error={errors.dob?.message}
              {...form.register("dob")}
            />
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label={patient ? "Patient number" : "Patient number (optional)"}
            autoComplete="off"
            hint={patient ? undefined : "Leave blank for the next number."}
            error={errors.patientNumber?.message}
            {...form.register("patientNumber")}
          />
          <SelectField
            label="Blood group (optional)"
            options={BLOOD_GROUP_OPTIONS}
            error={errors.bloodGroup?.message}
            {...form.register("bloodGroup")}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <FormField
            label="Emergency contact (optional)"
            autoComplete="off"
            error={errors.emergencyContactName?.message}
            {...form.register("emergencyContactName")}
          />
          <FormField
            label="Their phone"
            type="tel"
            autoComplete="off"
            error={errors.emergencyContactPhone?.message}
            {...form.register("emergencyContactPhone")}
          />
          <FormField
            label="Relation"
            autoComplete="off"
            placeholder="Mother, husband…"
            error={errors.emergencyContactRelation?.message}
            {...form.register("emergencyContactRelation")}
          />
        </div>
        {!disabled && (
          <div>
            <Button type="submit" disabled={pending || (patient !== null && !isDirty)}>
              {pending ? "Saving…" : patient ? "Save changes" : "Register patient"}
            </Button>
          </div>
        )}
      </fieldset>
    </form>
  );
}
