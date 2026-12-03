"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { DiscountApproval } from "@/modules/core/server";

import { issueDiscountApprovalAction } from "./actions";

const TIME = new Intl.DateTimeFormat("en-IN", { timeStyle: "short" });

/**
 * For managers: a one-time code the cashier enters to bill a discount above
 * the business's limit (one branch, up to a percentage, 15 minutes).
 */
export function ApproveDiscount({
  branches,
  limit,
}: {
  branches: { id: string; name: string }[];
  limit: number | null;
}) {
  const [open, setOpen] = useState(false);
  const [approval, setApproval] = useState<DiscountApproval | null>(null);
  const [pending, startTransition] = useTransition();
  const form = useForm<{ branchId: string; maxPercent: string }>({
    defaultValues: { branchId: branches[0]?.id ?? "", maxPercent: "" },
  });

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await issueDiscountApprovalAction(values);
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      setApproval(result.data);
    }),
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setApproval(null);
          form.reset();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          Approve a discount
        </Button>
      </DialogTrigger>
      <DialogContent>
        {approval ? (
          <div className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Approval code</DialogTitle>
              <DialogDescription>
                Give this to the cashier. It works once, for discounts up to {approval.maxPercent}%,
                until {TIME.format(new Date(approval.expiresAt))}.
              </DialogDescription>
            </DialogHeader>
            <p
              className="rounded-lg border bg-muted/40 py-4 text-center font-mono text-3xl tracking-[0.3em]"
              aria-live="polite"
            >
              {approval.code}
            </p>
            <DialogFooter>
              <DialogClose asChild>
                <Button>Done</Button>
              </DialogClose>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Approve a discount</DialogTitle>
              <DialogDescription>
                {limit === null
                  ? "There is no discount limit set, so no approval is needed right now."
                  : `Bills discounted by more than ${limit}% need approval.`}{" "}
                The code is shown once and can&apos;t be looked up later.
              </DialogDescription>
            </DialogHeader>
            <FormError message={form.formState.errors.root?.server?.message} />
            {branches.length > 1 && (
              <SelectField
                label="Branch"
                options={branches.map((b) => ({ value: b.id, label: b.name }))}
                error={form.formState.errors.branchId?.message}
                {...form.register("branchId")}
              />
            )}
            <FormField
              label="Up to (%)"
              inputMode="decimal"
              placeholder="100"
              hint="The biggest discount this code allows."
              error={form.formState.errors.maxPercent?.message}
              {...form.register("maxPercent")}
            />
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="ghost">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" disabled={pending}>
                {pending ? "Creating…" : "Create code"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
