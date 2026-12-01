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
import { Input } from "@/components/ui/input";

import { removeLimitOverrideAction, setLimitOverrideAction } from "./usage-actions";

const numberOrNull = (value: string) => (value.trim() === "" ? null : Number(value));

/** Set (or change) one metric's override: warning level, hard limit, expiry, reason. */
export function OverrideDialog({
  tenantId,
  metric,
  name,
  current,
}: {
  tenantId: string;
  metric: string;
  name: string;
  current: { soft: number | null; hard: number | null; expiresAt: string | null } | null;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [soft, setSoft] = useState(current?.soft?.toString() ?? "");
  const [hard, setHard] = useState(current?.hard?.toString() ?? "");
  const [expires, setExpires] = useState(current?.expiresAt?.slice(0, 10) ?? "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setError(null);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          {current ? "Change override" : "Override"}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Override {name.toLowerCase()} for this business</DialogTitle>
          <DialogDescription>
            Replaces the plan&apos;s limit until it expires. Leave a value empty for no limit of
            that kind.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            startTransition(async () => {
              const result = await setLimitOverrideAction(tenantId, metric, {
                soft: numberOrNull(soft),
                hard: numberOrNull(hard),
                reason,
                // End of the chosen day, India time.
                expiresAt: expires ? `${expires}T23:59:59+05:30` : null,
              });
              if (result.ok) {
                toast.success(`${name} override saved`);
                setOpen(false);
                setReason("");
              } else {
                setError(result.error.issues?.[0]?.message ?? result.error.message);
              }
            });
          }}
        >
          <div className="grid grid-cols-3 gap-2">
            <label className="flex flex-col gap-1.5 text-sm">
              Warning at
              <Input
                inputMode="numeric"
                value={soft}
                onChange={(e) => setSoft(e.target.value)}
                placeholder="None"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              Hard limit
              <Input
                inputMode="numeric"
                value={hard}
                onChange={(e) => setHard(e.target.value)}
                placeholder="Unlimited"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              Until
              <Input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
            </label>
          </div>
          <label htmlFor={id} className="text-sm font-medium">
            Reason (kept in the audit log)
          </label>
          <Input
            id={id}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={pending || reason.trim().length < 3}>
              {pending ? "Saving…" : "Save override"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RemoveOverride({
  tenantId,
  metric,
  name,
}: {
  tenantId: string;
  metric: string;
  name: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          Remove override
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Back to the plan&apos;s {name.toLowerCase()} limit?</DialogTitle>
          <DialogDescription>The plan&apos;s limit applies again at once.</DialogDescription>
        </DialogHeader>
        <label htmlFor={id} className="text-sm font-medium">
          Reason
        </label>
        <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button
            disabled={pending || reason.trim().length < 3}
            onClick={() =>
              startTransition(async () => {
                const result = await removeLimitOverrideAction(tenantId, metric, { reason });
                if (result.ok) {
                  toast.success(`${name} override removed`);
                  setOpen(false);
                } else {
                  toast.error(result.error.message);
                }
              })
            }
          >
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
