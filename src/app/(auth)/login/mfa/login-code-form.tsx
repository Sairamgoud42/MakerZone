"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTransition } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { Button } from "@/components/ui/button";
import { totpCodeSchema } from "@/modules/auth";

import { verifyLoginCodeAction } from "../../actions";

/** The 6-digit code from the member's authenticator (Task 11.9). */
export function LoginCodeForm({
  factorId,
  next,
  business,
}: {
  factorId: string;
  next: string;
  /** From a business's team sign-in (Task 12.5): its slug, already checked. */
  business?: string;
}) {
  const [pending, startTransition] = useTransition();
  const form = useForm<z.input<typeof totpCodeSchema>, unknown, z.output<typeof totpCodeSchema>>({
    resolver: zodResolver(totpCodeSchema),
    defaultValues: { factorId, code: "" },
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await verifyLoginCodeAction(values, next, business);
      if (!result.ok) applyActionError(form, result.error);
    }),
  );

  return (
    <form
      method="post"
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-4"
      aria-label="Authenticator code"
    >
      <FormError message={errors.root?.server?.message} />
      <FormField
        label="6-digit code"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        autoFocus
        error={errors.code?.message}
        {...form.register("code")}
      />
      <Button type="submit" disabled={pending}>
        {pending ? "Checking…" : "Continue"}
      </Button>
    </form>
  );
}
