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

import { cancelInvoiceAction } from "../actions";

/** Cancel with a reason; the number stays used. */
export function CancelInvoice({ id, number }: { id: string; number: string }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const form = useForm<{ reason: string }>({ defaultValues: { reason: "" } });

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await cancelInvoiceAction(id, values);
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      setOpen(false);
      toast.success(`Invoice ${number} cancelled.`);
    }),
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          Cancel invoice
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Cancel invoice {number}?</DialogTitle>
            <DialogDescription>
              It stays on record as cancelled and its number isn&apos;t reused. To correct an
              invoice that was paid, issue a credit note instead.
            </DialogDescription>
          </DialogHeader>
          <FormError message={form.formState.errors.root?.server?.message} />
          <FormField
            label="Reason"
            placeholder="Billed to the wrong customer"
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
              {pending ? "Cancelling…" : "Cancel invoice"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
