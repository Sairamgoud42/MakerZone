"use client";

import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";

/** Needs a client component: the confirm handler can't cross from the server. */
export function ConfirmDemo() {
  return (
    <ConfirmDialog
      trigger={<Button variant="outline">Ask to confirm</Button>}
      title="Cancel appointment?"
      description="The customer will be notified. This cannot be undone."
      confirmLabel="Cancel appointment"
      cancelLabel="Keep it"
      onConfirm={() => {
        toast.success("Confirmed.");
      }}
    />
  );
}
