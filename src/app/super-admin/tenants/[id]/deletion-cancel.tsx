"use client";

import { useId, useState, useTransition } from "react";
import { toast } from "sonner";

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
import { Textarea } from "@/components/ui/textarea";

import { cancelDeletionAction } from "./deletion-actions";

/** Cancels a scheduled deletion for the owners, with a reason (Super Admins). */
export function CancelDeletionDialog({ tenantId }: { tenantId: string }) {
  const reasonId = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    startTransition(async () => {
      const result = await cancelDeletionAction({ tenantId, reason });
      if (result.ok) {
        setOpen(false);
        setReason("");
        toast.success("Deletion cancelled");
      } else {
        setError(result.error.issues?.[0]?.message ?? result.error.message);
      }
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setError(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="self-start">
          Cancel the deletion
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel this business&apos;s deletion?</DialogTitle>
          <DialogDescription>
            For when its owners can&apos;t (a suspended business, a lost sign-in). Nothing is
            deleted, and the owners are told that MakerZone support cancelled it.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={reasonId} className="text-sm font-medium">
            Reason (kept in the deletion audit)
          </label>
          <Textarea
            id={reasonId}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={500}
            rows={3}
            aria-invalid={error ? true : undefined}
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Go back</Button>
          </DialogClose>
          <Button disabled={pending || reason.trim().length < 3} onClick={submit}>
            {pending ? "Saving…" : "Cancel the deletion"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
