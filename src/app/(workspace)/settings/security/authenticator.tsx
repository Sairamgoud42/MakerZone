"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { totpCodeSchema } from "@/modules/auth";

import {
  confirmAuthenticatorAction,
  removeAuthenticatorAction,
  startAuthenticatorSetupAction,
} from "./actions";

interface Enrollment {
  factorId: string;
  qrCode: string;
  secret: string;
}

/** Adds an authenticator app: QR code (or key), then a code from the app. */
function Setup() {
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const form = useForm<z.input<typeof totpCodeSchema>, unknown, z.output<typeof totpCodeSchema>>({
    resolver: zodResolver(totpCodeSchema),
    values: { factorId: enrollment?.factorId ?? "", code: "" },
  });
  const { errors } = form.formState;

  if (!enrollment) {
    return (
      <div className="flex flex-col items-start gap-2">
        {problem && <FormError message={problem} />}
        <Button
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              setProblem(null);
              const result = await startAuthenticatorSetupAction();
              if (result.ok) setEnrollment(result.data);
              else setProblem(result.error.message);
            })
          }
        >
          {pending ? "Preparing…" : "Set up an authenticator app"}
        </Button>
      </div>
    );
  }

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await confirmAuthenticatorAction(values);
      if (result.ok) toast.success("Two-step sign-in is on.");
      else applyActionError(form, result.error);
    }),
  );

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      aria-label="Set up an authenticator app"
      className="flex max-w-sm flex-col gap-4"
    >
      <p className="text-sm text-muted-foreground">
        Scan the code with an authenticator app (Google Authenticator, 1Password, Authy…), then
        enter the 6-digit code it shows.
      </p>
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
          <code className="font-mono break-all select-all">{enrollment.secret}</code>
        </p>
      </div>
      <FormError message={errors.root?.server?.message} />
      <FormField
        label="6-digit code"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        error={errors.code?.message}
        {...form.register("code")}
      />
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Checking…" : "Turn on"}
        </Button>
        <Button type="button" variant="outline" onClick={() => setEnrollment(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Remove({ factorId }: { factorId: string }) {
  return (
    <ConfirmDialog
      trigger={<Button variant="outline">Turn off two-step sign-in</Button>}
      title="Turn off two-step sign-in?"
      description="Your password alone will be enough to sign in."
      confirmLabel="Turn off"
      onConfirm={async () => {
        const result = await removeAuthenticatorAction(factorId);
        if (result.ok) toast.success("Two-step sign-in is off.");
        else toast.error(result.error.message);
      }}
    />
  );
}

/** Two-step sign-in for the signed-in member (Task 11.9). */
export function Authenticator({ factorId }: { factorId: string | null }) {
  return factorId ? (
    <div className="flex flex-col items-start gap-3">
      <p className="flex items-start gap-2 text-sm">
        <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
        <span>
          <span className="font-medium">On.</span> Signing in asks for a code from your
          authenticator app after your password.
        </span>
      </p>
      <Remove factorId={factorId} />
    </div>
  ) : (
    <div className="flex flex-col gap-3">
      <p className="flex items-start gap-2 text-sm">
        <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        <span>
          <span className="font-medium">Off.</span> Add an authenticator app so that a password
          alone isn&apos;t enough to sign in as you. Recommended for owners and admins.
        </span>
      </p>
      <Setup />
    </div>
  );
}
