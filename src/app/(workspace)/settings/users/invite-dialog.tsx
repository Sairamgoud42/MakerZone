"use client";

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

import { inviteAction } from "./actions";

interface InviteValues {
  email: string;
  roleIds: string[];
  allBranches: boolean;
  branchIds: string[];
}

const toggle = (list: string[], id: string, on: boolean) =>
  on ? [...new Set([...list, id])] : list.filter((x) => x !== id);

export function InviteDialog({
  roles,
  branches,
  canGiveAllBranches,
}: {
  roles: { id: string; key: string; name: string }[];
  branches: { id: string; name: string }[];
  /** False for branch-scoped inviters: they can only give their own branches. */
  canGiveAllBranches: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const defaults: InviteValues = {
    email: "",
    roleIds: roles.filter((r) => r.key === "staff").map((r) => r.id),
    allBranches: canGiveAllBranches,
    branchIds: canGiveAllBranches ? [] : branches.map((b) => b.id),
  };
  const form = useForm<InviteValues>({ defaultValues: defaults });
  const { errors } = form.formState;
  const roleIds = useWatch({ control: form.control, name: "roleIds" });
  const allBranches = useWatch({ control: form.control, name: "allBranches" });
  const branchIds = useWatch({ control: form.control, name: "branchIds" });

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
      else
        toast.warning(
          `Invitation created, but the email to ${result.data.email} failed. Resend it.`,
        );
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
        <Button size="sm">Invite someone</Button>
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

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Roles</legend>
            {roles.map((role) => (
              <label key={role.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={roleIds.includes(role.id)}
                  onChange={(e) =>
                    form.setValue("roleIds", toggle(roleIds, role.id, e.target.checked), {
                      shouldDirty: true,
                    })
                  }
                />
                {role.name}
              </label>
            ))}
            {errors.roleIds?.message && (
              <p className="text-sm text-destructive">{errors.roleIds.message}</p>
            )}
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Branches</legend>
            {canGiveAllBranches && (
              <div role="radiogroup" aria-label="Branch access" className="flex flex-col gap-2">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="branch-scope"
                    className="size-4 accent-primary"
                    checked={allBranches}
                    onChange={() => form.setValue("allBranches", true, { shouldDirty: true })}
                  />
                  All branches, including new ones
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="branch-scope"
                    className="size-4 accent-primary"
                    checked={!allBranches}
                    onChange={() => form.setValue("allBranches", false, { shouldDirty: true })}
                  />
                  Only these branches
                </label>
              </div>
            )}
            {!allBranches && (
              <div className="flex flex-col gap-2 pl-6">
                {branches.map((branch) => (
                  <label key={branch.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={branchIds.includes(branch.id)}
                      onChange={(e) =>
                        form.setValue("branchIds", toggle(branchIds, branch.id, e.target.checked), {
                          shouldDirty: true,
                        })
                      }
                    />
                    {branch.name}
                  </label>
                ))}
              </div>
            )}
            {errors.branchIds?.message && (
              <p className="text-sm text-destructive">{errors.branchIds.message}</p>
            )}
          </fieldset>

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
