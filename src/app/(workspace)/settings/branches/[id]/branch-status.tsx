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
import type { ActionResult } from "@/lib/http";

import { makeDefaultBranchAction, setBranchActiveAction } from "../actions";

export interface BranchStatusProps {
  id: string;
  name: string;
  isActive: boolean;
  isDefault: boolean;
  canChangeDefault: boolean;
  canChangeActive: boolean;
}

/** Default and active / inactive: business-wide changes, kept apart from the form. */
export function BranchStatus({
  id,
  name,
  isActive,
  isDefault,
  canChangeDefault,
  canChangeActive,
}: BranchStatusProps) {
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);

  const run = (action: () => Promise<ActionResult>, success: string) =>
    startTransition(async () => {
      const result = await action();
      setOpen(false);
      if (result.ok) toast.success(success);
      else toast.error(result.error.message);
    });

  if (isDefault) {
    return (
      <p className="text-sm text-muted-foreground">
        This is the default branch: new team members and bookings start here. To change it, make
        another active branch the default.
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {isActive && canChangeDefault && (
        <Button
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => run(() => makeDefaultBranchAction(id), `${name} is now the default.`)}
        >
          Make default
        </Button>
      )}
      {canChangeActive &&
        (isActive ? (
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
                  It stops taking bookings and disappears from branch pickers. Its history is kept,
                  and you can reactivate it later if your plan has room.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="ghost">Cancel</Button>
                </DialogClose>
                <Button
                  variant="destructive"
                  disabled={pending}
                  onClick={() =>
                    run(() => setBranchActiveAction(id, false), `${name} was deactivated.`)
                  }
                >
                  Deactivate
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => run(() => setBranchActiveAction(id, true), `${name} is active again.`)}
          >
            Reactivate
          </Button>
        ))}
      {!isActive && <span className="text-sm text-muted-foreground">This branch is inactive.</span>}
    </div>
  );
}
