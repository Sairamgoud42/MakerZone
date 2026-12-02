"use client";

import { useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { STAFF_COLOURS } from "@/modules/core";
import type { StaffMember } from "@/modules/core/server";
import { formatPhone } from "@/modules/customers";

import { createStaffAction, updateStaffAction } from "./actions";

interface StaffValues {
  displayName: string;
  designation: string;
  phone: string;
  email: string;
  colour: string;
  branchIds: string[];
  isBookable: boolean;
  tenantUserId: string;
}

export interface BranchChoice {
  id: string;
  name: string;
  /** The editor may assign staff to this branch (their branch scope). */
  allowed: boolean;
}

export interface LoginChoice {
  id: string;
  label: string;
}

/** Add (staff = null) or edit a staff profile. */
export function StaffForm({
  staff,
  branches,
  logins,
  disabled = false,
}: {
  staff: StaffMember | null;
  branches: BranchChoice[];
  /** Team members who can be linked; null when the editor can't see users. */
  logins: LoginChoice[] | null;
  disabled?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const onlyAllowed = branches.filter((b) => b.allowed);
  const form = useForm<StaffValues>({
    defaultValues: {
      displayName: staff?.displayName ?? "",
      designation: staff?.designation ?? "",
      phone: formatPhone(staff?.phone),
      email: staff?.email ?? "",
      colour: staff?.colour ?? STAFF_COLOURS[0],
      // A new profile starts in the editor's only branch, if they have one.
      branchIds: staff?.branchIds ?? (onlyAllowed.length === 1 ? [onlyAllowed[0].id] : []),
      isBookable: staff?.isBookable ?? true,
      tenantUserId: staff?.tenantUserId ?? "",
    },
  });
  const { errors, isDirty } = form.formState;
  const colour = useWatch({ control: form.control, name: "colour" });

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const { tenantUserId, ...rest } = values;
      // Without the users permission the link is not shown, so it is left alone.
      const payload = logins === null ? rest : { ...rest, tenantUserId };
      const result = staff
        ? await updateStaffAction(staff.id, payload)
        : await createStaffAction(payload);
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      toast.success("Staff profile saved.");
      form.reset(values);
    }),
  );

  const loginOptions = logins && [
    { value: "", label: "No login (doesn't use MakerZone)" },
    ...logins.map((l) => ({ value: l.id, label: l.label })),
  ];

  return (
    <form onSubmit={onSubmit} noValidate autoComplete="off" className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message} />
      <fieldset disabled={disabled || pending} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Name"
            hint="Shown to customers when they book, and on the calendar."
            error={errors.displayName?.message}
            {...form.register("displayName")}
          />
          <FormField
            label="Role or title (optional)"
            placeholder="Senior stylist, Dentist…"
            error={errors.designation?.message}
            {...form.register("designation")}
          />
          <FormField
            label="Phone (optional)"
            type="tel"
            error={errors.phone?.message}
            {...form.register("phone")}
          />
          <FormField
            label="Email (optional)"
            type="email"
            error={errors.email?.message}
            {...form.register("email")}
          />
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Works at</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {branches.map((b) => (
              <label key={b.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  value={b.id}
                  disabled={!b.allowed}
                  className="size-4 accent-primary"
                  {...form.register("branchIds")}
                />
                {b.name}
              </label>
            ))}
          </div>
          {errors.branchIds && (
            <p role="alert" className="text-sm text-destructive">
              {errors.branchIds.message ?? "Choose at least one branch."}
            </p>
          )}
        </fieldset>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Calendar colour</legend>
          <div className="flex flex-wrap items-center gap-2">
            {STAFF_COLOURS.map((c) => (
              <label key={c} className="cursor-pointer">
                <input
                  type="radio"
                  value={c}
                  className="peer sr-only"
                  aria-label={c}
                  {...form.register("colour")}
                />
                <span
                  aria-hidden
                  className="block size-7 rounded-full border-2 border-transparent ring-offset-2 ring-offset-background peer-checked:ring-2 peer-checked:ring-ring peer-focus-visible:ring-2 peer-focus-visible:ring-ring/50"
                  style={{ backgroundColor: c }}
                />
              </label>
            ))}
            <input
              type="color"
              aria-label="Another colour"
              className="h-7 w-10 cursor-pointer rounded-md border bg-transparent"
              value={/^#[0-9a-f]{6}$/.test(colour) ? colour : STAFF_COLOURS[0]}
              onChange={(e) => form.setValue("colour", e.target.value, { shouldDirty: true })}
            />
          </div>
          {errors.colour && <p className="text-sm text-destructive">{errors.colour.message}</p>}
        </fieldset>

        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            {...form.register("isBookable")}
          />
          <span>
            Takes appointments
            <span className="block text-muted-foreground">
              Turn off for people who don&apos;t serve customers, such as reception or managers.
            </span>
          </span>
        </label>

        {loginOptions && (
          <SelectField
            label="MakerZone login (optional)"
            hint="Link a team member so they see their own calendar."
            options={loginOptions}
            error={errors.tenantUserId?.message}
            {...form.register("tenantUserId")}
          />
        )}

        {!disabled && (
          <div>
            <Button type="submit" disabled={pending || (staff !== null && !isDirty)}>
              {pending ? "Saving…" : staff ? "Save changes" : "Add staff member"}
            </Button>
          </div>
        )}
      </fieldset>
    </form>
  );
}
