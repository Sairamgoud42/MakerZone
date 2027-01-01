"use client";

import { useState, useTransition } from "react";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import { approvePurchaseOrderAction, cancelPurchaseOrderAction } from "../actions";

/** Approve a draft (ready to send and receive against). */
export function ApproveOrder({ id }: { id: string }) {
  const [pending, startTransition] = useTransition();
  const approve = () =>
    startTransition(async () => {
      const result = await approvePurchaseOrderAction(id);
      if (result.ok) toast.success("Purchase order approved.");
      else toast.error(result.error.message);
    });
  return (
    <Button size="sm" disabled={pending} onClick={approve}>
      {pending ? "Approving…" : "Approve"}
    </Button>
  );
}

/** Cancel a draft or approved order with nothing received yet. */
export function CancelOrder({ id, number }: { id: string; number: string }) {
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");

  const cancel = () =>
    startTransition(async () => {
      const result = await cancelPurchaseOrderAction(id, { reason });
      if (result.ok) {
        setOpen(false);
        toast.success("Purchase order cancelled.");
      } else {
        toast.error(result.error.message);
      }
    });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={pending}>
          Cancel order
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel {number}?</DialogTitle>
          <DialogDescription>
            Nothing can be received against it after this. It stays in the list as cancelled, and
            its number isn&apos;t used again.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cancel-reason">Reason</Label>
          <Textarea
            id="cancel-reason"
            rows={2}
            maxLength={500}
            placeholder="Optional: supplier out of stock"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost">Keep it</Button>
          </DialogClose>
          <Button variant="destructive" disabled={pending} onClick={cancel}>
            {pending ? "Cancelling…" : "Cancel order"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
