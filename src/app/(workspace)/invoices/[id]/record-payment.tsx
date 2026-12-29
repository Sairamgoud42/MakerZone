"use client";

import { useState, useTransition } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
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
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  formatMoney,
  parsePaymentOption,
  paymentOption,
  type MembershipBalance,
} from "@/modules/core";

import { recordPaymentsAction } from "../actions";

interface Row {
  /** A method, or one of the customer's memberships (paymentOption). */
  method: string;
  amount: string;
  reference: string;
}

/** Whole paise, so the remaining-balance hint never shows float noise. */
const paise = (value: string | number) => {
  const n = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

/**
 * One payment or a split (cash + UPI …) against the balance. The database
 * refuses more than the balance; the idempotency key makes a double click
 * record once.
 */
export function RecordPayment({
  invoiceId,
  balance,
  currency,
  memberships,
}: {
  invoiceId: string;
  balance: number;
  currency: string;
  /** The customer's memberships with a balance to pay from. */
  memberships: MembershipBalance[];
}) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [pending, startTransition] = useTransition();
  const form = useForm<{ rows: Row[] }>({
    defaultValues: { rows: [{ method: "cash", amount: balance.toFixed(2), reference: "" }] },
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "rows" });
  const rows = useWatch({ control: form.control, name: "rows" });
  const remaining = paise(balance) - rows.reduce((sum, r) => sum + paise(r.amount), 0);

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await recordPaymentsAction(invoiceId, {
        idempotencyKey: key,
        payments: values.rows.map((r) => ({
          ...parsePaymentOption(r.method),
          amount: r.amount,
          reference: r.reference,
        })),
      });
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      setOpen(false);
      setKey(crypto.randomUUID());
      toast.success(
        result.data.status === "paid"
          ? "Paid in full."
          : `Payment recorded. ${formatMoney(result.data.balance, currency)} still due.`,
      );
    }),
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          form.reset({ rows: [{ method: "cash", amount: balance.toFixed(2), reference: "" }] });
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">Record payment</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Record payment</DialogTitle>
            <DialogDescription>
              {formatMoney(balance, currency)} due. Split it across methods if the customer pays
              part in cash and part by UPI.
            </DialogDescription>
          </DialogHeader>
          <FormError
            message={
              form.formState.errors.root?.server?.message ??
              (form.formState.errors as { payments?: { message?: string } }).payments?.message
            }
          />
          <div className="flex flex-col gap-2">
            {fields.map((field, i) => (
              <div
                key={field.id}
                className="grid grid-cols-[1fr_1fr_1.3fr_auto] items-center gap-2"
              >
                <NativeSelect
                  aria-label={`Payment ${i + 1} method`}
                  className="w-full"
                  {...form.register(`rows.${i}.method`, {
                    // From a balance: no more than it has.
                    onChange: (e: { target: { value: string } }) => {
                      const { customerMembershipId } = parsePaymentOption(e.target.value);
                      const held = memberships.find((m) => m.id === customerMembershipId);
                      if (held && paise(rows[i]?.amount ?? "") > paise(held.balance)) {
                        form.setValue(`rows.${i}.amount`, held.balance.toFixed(2));
                      }
                    },
                  })}
                >
                  {PAYMENT_METHODS.map((m) => (
                    <NativeSelectOption key={m} value={m}>
                      {PAYMENT_METHOD_LABELS[m]}
                    </NativeSelectOption>
                  ))}
                  {memberships.map((m) => (
                    <NativeSelectOption
                      key={m.id}
                      value={paymentOption({ method: "membership", customerMembershipId: m.id })}
                    >
                      {m.name} ({formatMoney(m.balance, currency)} left)
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Input
                  aria-label={`Payment ${i + 1} amount`}
                  inputMode="decimal"
                  {...form.register(`rows.${i}.amount`)}
                />
                <Input
                  aria-label={`Payment ${i + 1} reference`}
                  placeholder="UPI ref, last 4 digits…"
                  {...form.register(`rows.${i}.reference`)}
                />
                {fields.length > 1 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove payment ${i + 1}`}
                    onClick={() => remove(i)}
                  >
                    ×
                  </Button>
                ) : (
                  <span />
                )}
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between text-sm">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={fields.length >= 10 || remaining <= 0}
              onClick={() =>
                append({ method: "upi", amount: (remaining / 100).toFixed(2), reference: "" })
              }
            >
              Split payment
            </Button>
            <span className={remaining < 0 ? "text-destructive" : "text-muted-foreground"}>
              {remaining === 0
                ? "Pays the invoice in full"
                : remaining > 0
                  ? `${formatMoney(remaining / 100, currency)} will still be due`
                  : `${formatMoney(-remaining / 100, currency)} more than the balance`}
            </span>
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={pending || remaining < 0}>
              {pending ? "Recording…" : "Record"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
