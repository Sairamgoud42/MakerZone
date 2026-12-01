"use client";

import { useState, useTransition } from "react";

import { FormError } from "@/components/forms/form-error";
import { Button } from "@/components/ui/button";
import type { WizardStepSlug } from "@/modules/tenants";

import { completeStepAction } from "../actions";

/** Continue (and, for optional steps, Skip for now) on steps without their own form. */
export function StepButtons({
  step,
  continueLabel = "Continue",
  canSkip = false,
}: {
  step: WizardStepSlug;
  continueLabel?: string;
  canSkip?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();

  const complete = (status: "done" | "skipped") =>
    startTransition(async () => {
      setError(undefined);
      const result = await completeStepAction({ step, status });
      if (!result.ok) setError(result.error.message);
    });

  return (
    <div className="flex flex-col gap-3">
      <FormError message={error} />
      <div className="flex flex-wrap gap-3">
        <Button type="button" disabled={pending} onClick={() => complete("done")}>
          {continueLabel}
        </Button>
        {canSkip && (
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() => complete("skipped")}
          >
            Skip for now
          </Button>
        )}
      </div>
    </div>
  );
}

/** "Skip for now" next to a form's own submit button. */
export function SkipButton({ step }: { step: WizardStepSlug }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setError(undefined);
            const result = await completeStepAction({ step, status: "skipped" });
            if (!result.ok) setError(result.error.message);
          })
        }
      >
        Skip for now
      </Button>
      {error && (
        <p role="alert" className="basis-full text-sm text-destructive">
          {error}
        </p>
      )}
    </>
  );
}
