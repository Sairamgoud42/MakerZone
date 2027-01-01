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
import { PASSWORD_MIN_LENGTH, signUpSchema } from "@/modules/auth";
import { LEGAL_DOCUMENTS } from "@/modules/privacy";

import { signUpAction } from "../actions";

export function SignUpForm() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const form = useForm<z.input<typeof signUpSchema>, unknown, z.output<typeof signUpSchema>>({
    resolver: zodResolver(signUpSchema),
    defaultValues: { fullName: "", email: "", password: "" },
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await signUpAction(values);
      if (!result.ok) applyActionError(form, result.error);
      else setSentTo(values.email);
    }),
  );

  if (sentTo) {
    return (
      <div role="status" className="flex flex-col gap-3 text-sm">
        <p className="flex items-center gap-2 font-medium">
          <MailCheck aria-hidden className="size-5 text-success" />
          Check your email
        </p>
        <p className="text-muted-foreground">
          We sent a link to <span className="text-foreground">{sentTo}</span>. Open it to verify
          your address and finish setting up your account.
        </p>
        <p className="text-muted-foreground">
          Already verified?{" "}
          <Link href="/login" className="text-foreground underline-offset-4 hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    );
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message} />
      <FormField
        label="Your name"
        autoComplete="name"
        error={errors.fullName?.message}
        {...form.register("fullName")}
      />
      <FormField
        label="Work email"
        type="email"
        autoComplete="email"
        error={errors.email?.message}
        {...form.register("email")}
      />
      <FormField
        label="Password"
        type="password"
        autoComplete="new-password"
        hint={`At least ${PASSWORD_MIN_LENGTH} characters, with a letter and a number.`}
        error={errors.password?.message}
        {...form.register("password")}
      />
      <div className="flex flex-col gap-1">
        <label htmlFor="signup-accept-legal" className="flex items-start gap-2 text-sm">
          <input
            id="signup-accept-legal"
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            aria-invalid={errors.acceptLegal ? true : undefined}
            aria-describedby={errors.acceptLegal ? "signup-accept-legal-error" : undefined}
            {...form.register("acceptLegal")}
          />
          <span>
            I agree to the{" "}
            <Link
              href={LEGAL_DOCUMENTS.terms.href}
              target="_blank"
              className="underline underline-offset-4"
            >
              Terms of Service
            </Link>{" "}
            and the{" "}
            <Link
              href={LEGAL_DOCUMENTS.privacy.href}
              target="_blank"
              className="underline underline-offset-4"
            >
              Privacy Policy
            </Link>
            .
          </span>
        </label>
        {errors.acceptLegal && (
          <p id="signup-accept-legal-error" className="text-sm text-destructive">
            {errors.acceptLegal.message}
          </p>
        )}
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Creating account…" : "Create account"}
      </Button>
      <p className="text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link href="/login" className="text-foreground underline-offset-4 hover:underline">
          Sign in
        </Link>
      </p>
    </form>
  );
}
