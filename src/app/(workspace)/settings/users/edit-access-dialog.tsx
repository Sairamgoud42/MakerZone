"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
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
import { updateAccessAction } from "./actions";

/** Change a member's roles and branch scope. */
export function EditAccessDialog({
  memberId,
  name,
  current,
  options,
}: {
  memberId: string;
  name: string;
  current: AccessValue;
  options: AccessOptions;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const form = useForm<AccessValue>({ defaultValues: current });
  const { errors, isDirty } = form.formState;
  const [roleIds, allBranches, branchIds] = useWatch({
    control: form.control,
    name: ["roleIds", "allBranches", "branchIds"],
  });

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await updateAccessAction(memberId, {
        roleIds: values.roleIds,
        allBranches: values.allBranches,
        branchIds: values.allBranches ? [] : values.branchIds,
      });
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      toast.success(`${name}'s access was updated.`);
      form.reset(values);
      setOpen(false);
    }),
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) form.reset(current);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">
          Edit access
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Access for {name}</DialogTitle>
            <DialogDescription>
              What they can do comes from their roles; where, from their branches. Changes apply
              straight away.
            </DialogDescription>
          </DialogHeader>
          <FormError message={errors.root?.server?.message} />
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
            <Button type="submit" disabled={pending || !isDirty}>
              {pending ? "Saving…" : "Save access"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
