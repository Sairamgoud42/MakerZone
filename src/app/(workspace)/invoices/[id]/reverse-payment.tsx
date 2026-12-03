"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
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

import { reversePaymentAction } from "../actions";

/** Reverse a payment recorded by mistake; it stays on record with the reason. */
export function ReversePayment({ paymentId, label }: { paymentId: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const form = useForm<{ reason: string }>({ defaultValues: { reason: "" } });

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await reversePaymentAction(paymentId, values);
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      setOpen(false);
      toast.success("Payment reversed. The amount is due again.");
    }),
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          Reverse
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Reverse {label}?</DialogTitle>
            <DialogDescription>
              For a payment recorded by mistake. It stays on record as reversed, and the amount is
              due on the invoice again. Money already handed back is a refund (credit notes come
              later).
            </DialogDescription>
          </DialogHeader>
          <FormError message={form.formState.errors.root?.server?.message} />
          <FormField
            label="Reason"
            placeholder="Entered twice"
            error={form.formState.errors.reason?.message}
            {...form.register("reason")}
          />
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Keep it
              </Button>
            </DialogClose>
            <Button type="submit" variant="destructive" disabled={pending}>
              {pending ? "Reversing…" : "Reverse"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
