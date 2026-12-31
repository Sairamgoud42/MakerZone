"use client";

import { Trash2, Undo2 } from "lucide-react";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";

import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FINANCIAL_RECORDS_YEARS, type AccountDeletionState } from "@/modules/privacy";

import { cancelAccountDeletionAction, requestAccountDeletionAction } from "./actions";

const typed = (value: string) => value.trim().toLowerCase();

/** The danger zone of Your data: ask for the deletion, or cancel the one scheduled. */
export function AccountDeletionPanel({
  state,
  timeZone,
}: {
  state: AccountDeletionState;
  timeZone: string;
}) {
  const day = new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone });
  const deletion = state.deletion;

  if (deletion?.status === "scheduled") {
    return (
      <div className="flex flex-col gap-3" data-testid="deletion-scheduled">
        <p
          role="status"
          className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"
        >
          This business will be deleted on{" "}
          <strong>{day.format(new Date(deletion.scheduledFor))}</strong>.
          {deletion.requestedBy ? ` ${deletion.requestedBy} asked for it` : " It was asked for"} on{" "}
          {day.format(new Date(deletion.requestedAt))}. Until then everything works as usual, and
          any owner can cancel it.
        </p>
        <CancelDeletionButton />
      </div>
    );
  }
  if (deletion?.status === "deleting") {
    return (
      <p role="status" className="text-sm text-muted-foreground" data-testid="deletion-started">
        The deletion has started and can&apos;t be stopped.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>
          After {state.graceDays} days we delete the business: its customers, appointments, team,
          services, files, settings and everything else. This can&apos;t be undone.
        </li>
        <li>
          Until then everything works as usual, and any owner can cancel. Your plan stops renewing
          now.
        </li>
        <li>
          The invoices and payments the law asks us to keep stay for {FINANCIAL_RECORDS_YEARS}{" "}
          years, without your customers&apos; details, and are then deleted too.
        </li>
        <li>Export your data first if you want a copy.</li>
      </ul>
      {deletion?.status === "cancelled" && deletion.cancelledAt && (
        <p className="text-sm text-muted-foreground" data-testid="deletion-cancelled">
          The last deletion was cancelled on {day.format(new Date(deletion.cancelledAt))}
          {deletion.cancelledBy ? ` by ${deletion.cancelledBy}` : ""}.
        </p>
      )}
      <RequestDeletionForm confirmWith={state.confirmWith} graceDays={state.graceDays} />
    </div>
  );
}

function RequestDeletionForm({
  confirmWith,
  graceDays,
}: {
  confirmWith: string;
  graceDays: number;
}) {
  const reasonId = useId();
  const [confirm, setConfirm] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const matches = typed(confirm) === confirmWith;

  const submit = () =>
    startTransition(async () => {
      setError(null);
      const result = await requestAccountDeletionAction({ confirm, reason });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      toast.success(`The business will be deleted in ${graceDays} days. We've told its owners.`);
    });

  return (
    <form
      className="flex max-w-md flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (matches) submit();
      }}
    >
      <FormError message={error ?? undefined} />
      <FormField
        label={`Type ${confirmWith} to confirm`}
        value={confirm}
        onChange={(event) => setConfirm(event.target.value)}
        autoComplete="off"
        spellCheck={false}
        hint="Your business's web address name."
        data-testid="deletion-confirm"
      />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={reasonId}>Why are you leaving? (optional)</Label>
        <Textarea
          id={reasonId}
          value={reason}
          maxLength={500}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <div>
        <Button
          type="submit"
          variant="destructive"
          disabled={!matches || pending}
          data-testid="request-deletion"
        >
          <Trash2 aria-hidden />
          {pending ? "Asking…" : "Delete this business"}
        </Button>
      </div>
    </form>
  );
}

function CancelDeletionButton() {
  const [error, setError] = useState<string | null>(null);

  const cancel = async () => {
    setError(null);
    const result = await cancelAccountDeletionAction();
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    toast.success("The deletion is cancelled. If your plan stopped renewing, choose it again.");
  };

  return (
    <div className="flex flex-col items-start gap-2">
      <FormError message={error ?? undefined} />
      <ConfirmDialog
        trigger={
          <Button variant="outline" data-testid="cancel-deletion">
            <Undo2 aria-hidden />
            Cancel the deletion
          </Button>
        }
        title="Keep this business?"
        description="The deletion is cancelled and everything stays as it is. The owners are told."
        confirmLabel="Keep the business"
        cancelLabel="Go back"
        destructive={false}
        onConfirm={cancel}
      />
    </div>
  );
}
