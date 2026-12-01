"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { Button } from "@/components/ui/button";
import { totpCodeSchema } from "@/modules/auth";

import { startEnrollmentAction, verifyCodeAction } from "./actions";

interface Enrollment {
  factorId: string;
  qrCode: string;
  secret: string;
}

/**
 * Verify with an existing authenticator (factorId), or enrol a new one first:
 * the QR code comes from the server; the secret is shown for manual entry.
 */
export function MfaForm({ factorId }: { factorId: string | null }) {
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const activeFactor = factorId ?? enrollment?.factorId ?? "";

  useEffect(() => {
    if (factorId) return;
    let cancelled = false;
    void startEnrollmentAction().then((result) => {
      if (cancelled) return;
      if (result.ok) setEnrollment(result.data);
      else setSetupError(result.error.message);
    });
    return () => {
      cancelled = true;
    };
  }, [factorId]);

  const form = useForm<z.input<typeof totpCodeSchema>, unknown, z.output<typeof totpCodeSchema>>({
    resolver: zodResolver(totpCodeSchema),
    values: { factorId: activeFactor, code: "" },
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await verifyCodeAction(values);
      if (!result.ok) applyActionError(form, result.error);
    }),
  );

  if (!factorId && !enrollment) {
    return setupError ? (
      <FormError message={setupError} />
    ) : (
      <p className="text-sm text-muted-foreground">Preparing your QR code…</p>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {enrollment && (
        <div className="flex flex-col items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- an SVG data URL from Supabase Auth */}
          <img
            src={enrollment.qrCode}
            alt="QR code for your authenticator app"
            width={180}
            height={180}
            className="rounded-md bg-white p-2"
          />
          <p className="text-center text-xs text-muted-foreground">
            Can&apos;t scan it? Enter this key:{" "}
            <code className="font-mono break-all select-all" data-testid="totp-secret">
              {enrollment.secret}
            </code>
          </p>
        </div>
      )}
      <FormError message={errors.root?.server?.message} />
      <FormField
        label="6-digit code"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        error={errors.code?.message}
        {...form.register("code")}
      />
      <Button type="submit" disabled={pending}>
        {pending ? "Checking…" : "Verify"}
      </Button>
    </form>
  );
}
