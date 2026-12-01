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
import type { StatusAction, TenantStatus } from "@/modules/saas";

import { changeTenantStatusAction } from "./actions";

const COPY: Record<
  StatusAction,
  { button: string; done: string; title: string; description: string; destructive: boolean }
> = {
  suspend: {
    button: "Suspend",
    done: "Business suspended",
    title: "Suspend this business?",
    description:
      "Nobody in the business can use the workspace and its public pages go offline until you reactivate it. Data is kept. The owner is emailed with your reason.",
    destructive: true,
  },
  activate: {
    button: "Reactivate",
    done: "Business reactivated",
    title: "Reactivate this business?",
    description: "The team can sign in again and the public pages come back. The owner is emailed.",
    destructive: false,
  },
  close: {
    button: "Close",
    done: "Business closed",
    title: "Close this business?",
    description:
      "The business disappears from its members' workspaces and its public pages go offline. Data is kept; deleting it is a separate process. You can reactivate it later.",
    destructive: true,
  },
};

/** Which actions make sense in each status. */
const AVAILABLE: Record<TenantStatus, StatusAction[]> = {
  active: ["suspend", "close"],
  suspended: ["activate", "close"],
  closed: ["activate"],
};

function ActionDialog({ tenantId, action }: { tenantId: string; action: StatusAction }) {
  const copy = COPY[action];
  const reasonId = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    startTransition(async () => {
      const result = await changeTenantStatusAction({ tenantId, action, reason });
      if (result.ok) {
        setOpen(false);
        setReason("");
        toast.success(copy.done);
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
        <Button variant={copy.destructive ? "destructive" : "default"} size="sm">
          {copy.button}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={reasonId} className="text-sm font-medium">
            Reason (recorded in the audit log{action !== "close" ? " and sent to the owner" : ""})
          </label>
          <textarea
            id={reasonId}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={500}
            rows={3}
            aria-invalid={error ? true : undefined}
            className="rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button
            variant={copy.destructive ? "destructive" : "default"}
            disabled={pending || reason.trim().length < 3}
            onClick={submit}
          >
            {pending ? "Saving…" : copy.button}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function StatusActions({ tenantId, status }: { tenantId: string; status: TenantStatus }) {
  return (
    <div className="flex gap-2">
      {AVAILABLE[status].map((action) => (
        <ActionDialog key={action} tenantId={tenantId} action={action} />
      ))}
    </div>
  );
}
