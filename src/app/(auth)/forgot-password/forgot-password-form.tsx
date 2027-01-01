"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { MailCheck } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { Button } from "@/components/ui/button";
import { forgotPasswordSchema } from "@/modules/auth";
import { teamSignInPath } from "@/modules/tenants";

import { forgotPasswordAction } from "../actions";

/** `business`: from a business's team sign-in (Task 12.5); its slug, already checked. */
export function ForgotPasswordForm({ business }: { business?: string }) {
  const signIn = business ? teamSignInPath(business) : "/login";
  const [sent, setSent] = useState(false);
  const [pending, startTransition] = useTransition();
  const form = useForm<
    z.input<typeof forgotPasswordSchema>,
    unknown,
    z.output<typeof forgotPasswordSchema>
  >({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await forgotPasswordAction(values, business);
      if (!result.ok) applyActionError(form, result.error);
      else setSent(true);
    }),
  );

  if (sent) {
    // Same message whether or not the email is registered.
    return (
      <div role="status" className="flex flex-col gap-3 text-sm">
        <p className="flex items-center gap-2 font-medium">
          <MailCheck aria-hidden className="size-5 text-success" />
          Check your email
        </p>
        <p className="text-muted-foreground">
          If an account exists for that address, we sent a link to reset the password. The link
          works once.
        </p>
        <Link href={signIn} className="underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message} />
      <FormField
        label="Email"
        type="email"
        autoComplete="email"
        error={errors.email?.message}
        {...form.register("email")}
      />
      <Button type="submit" disabled={pending}>
        {pending ? "Sending…" : "Send reset link"}
      </Button>
      <Link
        href={signIn}
        className="text-center text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        Back to sign in
      </Link>
    </form>
  );
}
