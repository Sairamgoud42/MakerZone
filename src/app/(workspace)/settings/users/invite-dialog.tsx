"use client";

import { UserPlus } from "lucide-react";
import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

import { AccessFields, type AccessOptions, type AccessValue } from "./access-fields";
import { inviteAction } from "./actions";

interface InviteValues extends AccessValue {
  email: string;
}

export function InviteDialog({
  options,
  defaultRoleIds,
}: {
  options: AccessOptions;
  defaultRoleIds: string[];
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const defaults: InviteValues = {
    email: "",
    roleIds: defaultRoleIds,
    allBranches: options.canGiveAllBranches,
    branchIds: options.canGiveAllBranches ? [] : options.branches.map((b) => b.id),
  };
  const form = useForm<InviteValues>({ defaultValues: defaults });
  const { errors } = form.formState;
  const [roleIds, allBranches, branchIds] = useWatch({
    control: form.control,
    name: ["roleIds", "allBranches", "branchIds"],
  });

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await inviteAction({
        email: values.email,
        roleIds: values.roleIds,
        allBranches: values.allBranches,
        branchIds: values.allBranches ? [] : values.branchIds,
      });
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      if (result.data.emailSent) toast.success(`Invitation sent to ${result.data.email}.`);
      else {
        toast.warning(
          `Invitation created, but the email to ${result.data.email} failed. Resend it.`,
        );
      }
      form.reset(defaults);
      setOpen(false);
    }),
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) form.reset(defaults);
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <UserPlus aria-hidden />
          Invite someone
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Invite someone</DialogTitle>
            <DialogDescription>
              They get an email with a link to join. It works for 7 days.
            </DialogDescription>
          </DialogHeader>
          <FormError message={errors.root?.server?.message} />
          <FormField
            label="Email"
            type="email"
            autoComplete="off"
            error={errors.email?.message}
            {...form.register("email")}
          />
          <AccessFields
            value={{ roleIds, allBranches, branchIds }}
            onChange={(next) => {
              form.setValue("roleIds", next.roleIds, { shouldDirty: true });
              form.setValue("allBranches", next.allBranches, { shouldDirty: true });
              form.setValue("branchIds", next.branchIds, { shouldDirty: true });
            }}
            options={options}
            errors={{ roleIds: errors.roleIds?.message, branchIds: errors.branchIds?.message }}
          />
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "Sending…" : "Send invitation"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
