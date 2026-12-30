"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import type { InvitableRole } from "@/modules/tenants/server";

import { inviteAction } from "../actions";

interface InviteValues {
  email: string;
  roleIds: string;
}

/** One invitation at a time; the new member can work in every branch. */
export function InviteForm({ roles }: { roles: InvitableRole[] }) {
  const [pending, startTransition] = useTransition();
  const [sent, setSent] = useState<string>();
  const defaultRole = roles.find((role) => role.key === "staff") ?? roles[0];
  const form = useForm<InviteValues>({
    defaultValues: { email: "", roleIds: defaultRole?.id ?? "" },
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      setSent(undefined);
      const result = await inviteAction({
        email: values.email,
        roleIds: values.roleIds ? [values.roleIds] : [],
        allBranches: true,
        branchIds: [],
      });
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      setSent(
        result.data.emailSent
          ? `Invitation sent to ${result.data.email}.`
          : `Invitation created for ${result.data.email}, but the email could not be sent. Resend it from Users later.`,
      );
      form.reset({ email: "", roleIds: values.roleIds });
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message} />
      {sent && (
        <p role="status" className="text-sm text-success">
          {sent}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
        <FormField
          label="Email"
          type="email"
          autoComplete="off"
          error={errors.email?.message}
          {...form.register("email")}
        />
        <SelectField
          label="Role"
          options={roles.map((role) => ({ value: role.id, label: role.name }))}
          error={errors.roleIds?.message}
          {...form.register("roleIds")}
        />
      </div>
      <div>
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Sending…" : "Send invitation"}
        </Button>
      </div>
    </form>
  );
}
