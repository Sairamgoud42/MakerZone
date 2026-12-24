"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/http/action-result";
import type { PaymentAccount } from "@/modules/core";

interface Values {
  keyId: string;
  keySecret: string;
}

const MODE_LABEL: Record<PaymentAccount["mode"], string> = {
  live: "Live: customers pay real money",
  test: "Test: no money moves",
};

/** Connect (or replace) the business's Razorpay keys, or disconnect them (Task 10.6). */
export function PaymentAccountForm({
  account,
  canManage,
  onConnect,
  onDisconnect,
}: {
  account: PaymentAccount | null;
  canManage: boolean;
  onConnect: (values: Values) => Promise<ActionResult>;
  onDisconnect: () => Promise<ActionResult>;
}) {
  const [pending, startTransition] = useTransition();
  const [replacing, setReplacing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const form = useForm<Values>({ defaultValues: { keyId: "", keySecret: "" } });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await onConnect(values);
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      form.reset({ keyId: "", keySecret: "" });
      setReplacing(false);
      toast.success("Razorpay account connected.");
    }),
  );

  const disconnect = () =>
    startTransition(async () => {
      setProblem(null);
      const result = await onDisconnect();
      if (!result.ok) {
        setProblem(result.error.message);
        return;
      }
      toast.success("Razorpay account disconnected.");
    });

  return (
    <div className="flex flex-col gap-4">
      {account ? (
        <dl className="grid gap-2 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="text-muted-foreground">Key id</dt>
          <dd className="font-mono">{account.keyId}</dd>
          <dt className="text-muted-foreground">Mode</dt>
          <dd>{MODE_LABEL[account.mode]}</dd>
          <dt className="text-muted-foreground">Connected</dt>
          <dd>
            {new Date(account.connectedAt).toLocaleDateString("en-IN", { dateStyle: "medium" })}
          </dd>
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">No Razorpay account is connected.</p>
      )}

      {canManage && (!account || replacing) && (
        <form onSubmit={onSubmit} noValidate className="flex max-w-md flex-col gap-4">
          <FormError message={errors.root?.server?.message} />
          <FormField
            label="Key id"
            hint="In Razorpay: Account & Settings, API keys. It starts with rzp_live_ or rzp_test_."
            autoComplete="off"
            spellCheck={false}
            error={errors.keyId?.message}
            {...form.register("keyId")}
          />
          <FormField
            label="Key secret"
            type="password"
            autoComplete="new-password"
            hint="Kept encrypted. It is never shown again, not even to you."
            error={errors.keySecret?.message}
            {...form.register("keySecret")}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? "Checking with Razorpay…" : account ? "Replace keys" : "Connect"}
            </Button>
            {replacing && (
              <Button type="button" variant="ghost" onClick={() => setReplacing(false)}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}

      {canManage && account && !replacing && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => setReplacing(true)}>
            Replace keys
          </Button>
          <Button type="button" variant="ghost" disabled={pending} onClick={disconnect}>
            {pending ? "Disconnecting…" : "Disconnect"}
          </Button>
        </div>
      )}
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}
