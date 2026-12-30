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

import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { grantMessagingCreditsAction } from "./usage-actions";

const LABEL = { sms: "SMS", whatsapp: "WhatsApp" } as const;

/** Add SMS or WhatsApp credits (a top-up), or take some away (a correction). */
export function GrantCreditsDialog({ tenantId }: { tenantId: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<"sms" | "whatsapp">("sms");
  const [amount, setAmount] = useState("");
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
        <Button size="sm" variant="outline">
          Add or remove credits
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Messaging credits</DialogTitle>
          <DialogDescription>
            One credit is one message, used once the month&apos;s allowance is. A negative number
            takes credits away (never below 0).
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            startTransition(async () => {
              const result = await grantMessagingCreditsAction(tenantId, {
                channel,
                amount,
                reason,
              });
              if (result.ok) {
                toast.success(`${LABEL[channel]} credits saved`);
                setOpen(false);
                setAmount("");
                setReason("");
              } else {
                setError(result.error.issues?.[0]?.message ?? result.error.message);
              }
            });
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1.5 text-sm">
              Channel
              <NativeSelect
                className="w-full"
                value={channel}
                onChange={(e) => setChannel(e.target.value as "sms" | "whatsapp")}
              >
                <NativeSelectOption value="sms">SMS</NativeSelectOption>
                <NativeSelectOption value="whatsapp">WhatsApp</NativeSelectOption>
              </NativeSelect>
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              Credits
              <Input
                inputMode="numeric"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="e.g. 1000 or -50"
              />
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
            placeholder="e.g. 1,000 SMS paid by bank transfer, ref 1234"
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
            <Button
              type="submit"
              disabled={pending || amount.trim() === "" || reason.trim().length < 3}
            >
              {pending ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
