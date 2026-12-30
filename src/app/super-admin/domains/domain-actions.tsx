"use client";

import { RefreshCw } from "lucide-react";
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

import { adminCheckDomainAction, adminRemoveDomainAction } from "./actions";

/** Check now, and remove with a reason the business is told. */
export function DomainActions({
  id,
  hostname,
  business,
  removing,
}: {
  id: string;
  hostname: string;
  business: string;
  removing: boolean;
}) {
  const reasonId = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();

  if (removing) return <span className="text-xs text-muted-foreground">Being removed</span>;

  return (
    <div className="flex flex-wrap justify-end gap-1">
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        aria-label={`Check ${hostname} now`}
        onClick={() =>
          startTransition(async () => {
            const result = await adminCheckDomainAction(id);
            if (result.ok) toast.success(`${hostname} checked`);
            else toast.error(result.error.message);
          })
        }
      >
        <RefreshCw aria-hidden />
        Check
      </Button>
      <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <DialogTrigger asChild>
          <Button size="sm" variant="ghost" aria-label={`Remove ${hostname}`}>
            Remove
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove {hostname}?</DialogTitle>
            <DialogDescription>
              {business}&apos;s site stops opening at this domain at once. Their owners are told,
              with your reason. Their MakerZone address keeps working.
            </DialogDescription>
          </DialogHeader>
          <label htmlFor={reasonId} className="text-sm font-medium">
            Reason (the business sees it)
          </label>
          <Textarea
            id={reasonId}
            rows={3}
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={pending}>
                Cancel
              </Button>
            </DialogClose>
            <Button
              variant="destructive"
              disabled={pending || reason.trim().length < 3}
              onClick={() =>
                startTransition(async () => {
                  const result = await adminRemoveDomainAction(id, { reason });
                  if (result.ok) {
                    toast.success(`${hostname} removed`);
                    setOpen(false);
                    setReason("");
                  } else {
                    toast.error(result.error.message);
                  }
                })
              }
            >
              Remove domain
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
