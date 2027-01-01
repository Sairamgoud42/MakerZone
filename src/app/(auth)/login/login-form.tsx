"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { Button } from "@/components/ui/button";
import { signInSchema } from "@/modules/auth";

import { loginAction } from "../actions";

const LINK_ERRORS: Record<string, string> = {
  link_expired: "That link has expired or was already used. Sign in, or request a new link.",
  invalid_link: "That link is not valid. Sign in, or request a new link.",
};

/** `business`: a business's team sign-in (Task 12.5); its slug, already checked. */
export function LoginForm({ business }: { business?: string }) {
  const searchParams = useSearchParams();
  const next = searchParams.get("next") ?? undefined;
  const linkError = LINK_ERRORS[searchParams.get("error") ?? ""];

  const [pending, startTransition] = useTransition();
  const form = useForm<z.input<typeof signInSchema>, unknown, z.output<typeof signInSchema>>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: "", password: "" },
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await loginAction(values, next, business);
      if (!result.ok) applyActionError(form, result.error);
    }),
  );

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormError message={errors.root?.server?.message ?? linkError} />
      <FormField
        label="Email"
        type="email"
        autoComplete="email"
        error={errors.email?.message}
        {...form.register("email")}
      />
      <FormField
        label="Password"
        type="password"
        autoComplete="current-password"
        error={errors.password?.message}
        {...form.register("password")}
      />
      <div className="-mt-2 text-right text-sm">
        <Link
          href={
            business
              ? `/forgot-password?business=${encodeURIComponent(business)}`
              : "/forgot-password"
          }
          className="text-muted-foreground underline-offset-4 hover:underline"
        >
          Forgot password?
        </Link>
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </Button>
      {/* A business's team is invited; nobody signs up from its page. */}
      {!business && (
        <p className="text-center text-sm text-muted-foreground">
          New to MakerZone?{" "}
          <Link href="/signup" className="text-foreground underline-offset-4 hover:underline">
            Create an account
          </Link>
        </p>
      )}
    </form>
  );
}
