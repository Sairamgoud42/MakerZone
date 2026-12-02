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

import { setStaffActiveAction } from "../actions";

/** Deactivate (with confirmation) or reactivate a staff member. */
export function StaffStatus({
  id,
  name,
  isActive,
}: {
  id: string;
  name: string;
  isActive: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);

  const run = (active: boolean) =>
    startTransition(async () => {
      const result = await setStaffActiveAction(id, active);
      setOpen(false);
      if (result.ok) toast.success(active ? `${name} is active again.` : `${name} is deactivated.`);
      else toast.error(result.error.message);
    });

  if (!isActive) {
    return (
      <Button variant="outline" size="sm" disabled={pending} onClick={() => run(true)}>
        Reactivate
      </Button>
    );
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={pending}>
          Deactivate
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Deactivate {name}?</DialogTitle>
          <DialogDescription>
            They can no longer be booked and leave the staff list. Their past appointments and
            invoices keep their name, and you can reactivate them later.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost">Cancel</Button>
          </DialogClose>
          <Button variant="destructive" disabled={pending} onClick={() => run(false)}>
            {pending ? "Deactivating…" : "Deactivate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
