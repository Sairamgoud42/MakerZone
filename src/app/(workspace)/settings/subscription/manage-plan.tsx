"use client";

/**
 * Cancelling the plan, and undoing that (§16.3, Task 9.4). Cancelling ends the
 * plan with the period paid for (POST /api/v1/subscription/cancel), once the
 * owner confirms. A plan paid by hand can be resumed before then
 * (POST /api/v1/subscription/resume); one paid online is kept by choosing a
 * plan again, since Razorpay can't renew a subscription told to stop.
 */
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
import { apiFetch, isApiError } from "@/lib/query";
import type { CancelledSubscription } from "@/modules/subscriptions";

const DATE = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });
const fmt = (iso: string) => DATE.format(new Date(iso));
const reason = (error: unknown, fallback: string) => (isApiError(error) ? error.message : fallback);

export function CancelPlan({
  tenantId,
  planName,
  endsAt,
  scheduledPlanName,
}: {
  tenantId: string;
  planName: string;
  /** The end of the period paid for. */
  endsAt: string;
  /** A change waiting for the period end, which cancelling drops. */
  scheduledPlanName?: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const cancel = useMutation({
    mutationFn: () =>
      apiFetch<CancelledSubscription>("/api/v1/subscription/cancel", {
        method: "POST",
        headers: { "x-tenant-id": tenantId },
      }),
    onSuccess: (cancelled) => {
      setOpen(false);
      toast.success(`Cancelled. Your plan ends on ${fmt(cancelled.endsAt)}.`);
      router.refresh();
    },
    onError: (error) => toast.error(reason(error, "The plan wasn't cancelled.")),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          Cancel plan
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel the {planName} plan?</DialogTitle>
          <DialogDescription>
            It ends on {fmt(endsAt)} and won&apos;t renew. Everything works until then, nothing is
            refunded, and your data is kept afterwards.
            {scheduledPlanName && ` The change to the ${scheduledPlanName} plan won't happen.`} You
            can choose a plan again at any time.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost">Keep the plan</Button>
          </DialogClose>
          <Button variant="destructive" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
            {cancel.isPending ? "Cancelling…" : "Cancel plan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Undoes the cancellation of a plan paid by hand. */
export function ResumePlan({ tenantId }: { tenantId: string }) {
  const router = useRouter();
  const resume = useMutation({
    mutationFn: () =>
      apiFetch<{ resumed: true }>("/api/v1/subscription/resume", {
        method: "POST",
        headers: { "x-tenant-id": tenantId },
      }),
    onSuccess: () => {
      toast.success("Cancellation undone: your plan continues.");
      router.refresh();
    },
    onError: (error) => toast.error(reason(error, "The cancellation wasn't undone.")),
  });

  return (
    <Button variant="outline" size="sm" disabled={resume.isPending} onClick={() => resume.mutate()}>
      {resume.isPending ? "Undoing…" : "Undo the cancellation"}
    </Button>
  );
}
