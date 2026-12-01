"use client";

import { useId, useState, useTransition, type ReactNode } from "react";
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
import type { ActionResult } from "@/lib/http/action-result";

import {
  assignPlanAction,
  compAction,
  extendTrialAction,
  setAddonAction,
} from "./subscription-actions";

const selectClass =
  "h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30";

/**
 * A button that opens a dialog with the given fields plus a required reason.
 * `submit` receives the reason; the dialog closes on success.
 */
function ChangeDialog({
  label,
  title,
  description,
  done,
  children,
  submit,
  variant = "outline",
}: {
  label: string;
  title: string;
  description: string;
  done: string;
  children?: ReactNode;
  submit: (reason: string) => Promise<ActionResult>;
  variant?: "outline" | "default" | "ghost";
}) {
  const reasonId = useId();
  const [open, setOpen] = useState(false);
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
        <Button size="sm" variant={variant}>
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            startTransition(async () => {
              const result = await submit(reason);
              if (result.ok) {
                toast.success(done);
                setOpen(false);
                setReason("");
              } else {
                setError(result.error.issues?.[0]?.message ?? result.error.message);
              }
            });
          }}
        >
          {children}
          <label htmlFor={reasonId} className="text-sm font-medium">
            Reason (kept in the history and audit log)
          </label>
          <Input
            id={reasonId}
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
              {pending ? "Saving…" : label}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AssignPlan({
  tenantId,
  plans,
  current,
}: {
  tenantId: string;
  plans: { key: string; name: string; isPublic: boolean }[];
  current: { planKey: string; billingCycle: "monthly" | "yearly" } | null;
}) {
  const [planKey, setPlanKey] = useState(current?.planKey ?? plans[0]?.key ?? "");
  const [cycle, setCycle] = useState<"monthly" | "yearly">(current?.billingCycle ?? "monthly");
  return (
    <ChangeDialog
      label="Assign plan"
      variant="default"
      title="Assign a plan"
      description="Sets the plan and starts a paid period from today (a trial becomes a paid subscription). Use this for payments taken offline."
      done="Plan assigned"
      submit={(reason) => assignPlanAction(tenantId, { planKey, billingCycle: cycle, reason })}
    >
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="Plan"
          value={planKey}
          onChange={(e) => setPlanKey(e.target.value)}
          className={selectClass}
        >
          {plans.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
              {p.isPublic ? "" : " (hidden)"}
            </option>
          ))}
        </select>
        <select
          aria-label="Billing cycle"
          value={cycle}
          onChange={(e) => setCycle(e.target.value as "monthly" | "yearly")}
          className={selectClass}
        >
          <option value="monthly">Monthly</option>
          <option value="yearly">Yearly</option>
        </select>
      </div>
    </ChangeDialog>
  );
}

function DaysChange({ tenantId, kind }: { tenantId: string; kind: "trial" | "comp" }) {
  const [days, setDays] = useState("14");
  const trial = kind === "trial";
  return (
    <ChangeDialog
      label={trial ? "Extend trial" : "Comp days"}
      title={trial ? "Extend the trial" : "Give free days"}
      description={
        trial
          ? "Adds days to the trial (from today if it has already ended)."
          : "Extends the paid period for free and makes an overdue or read-only subscription active again."
      }
      done={trial ? "Trial extended" : "Days added"}
      submit={(reason) =>
        (trial ? extendTrialAction : compAction)(tenantId, { days: Number(days), reason })
      }
    >
      <label className="flex items-center gap-2 text-sm">
        Days
        <Input
          type="number"
          min={1}
          max={trial ? 90 : 366}
          value={days}
          onChange={(e) => setDays(e.target.value)}
          className="h-8 w-24"
        />
      </label>
    </ChangeDialog>
  );
}

export const ExtendTrial = ({ tenantId }: { tenantId: string }) => (
  <DaysChange tenantId={tenantId} kind="trial" />
);
export const CompDays = ({ tenantId }: { tenantId: string }) => (
  <DaysChange tenantId={tenantId} kind="comp" />
);

export function AddAddon({
  tenantId,
  options,
}: {
  tenantId: string;
  options: { key: string; name: string }[];
}) {
  const [moduleKey, setModuleKey] = useState(options[0]?.key ?? "");
  if (options.length === 0) return null;
  return (
    <ChangeDialog
      label="Add add-on"
      title="Add an add-on module"
      description="The business gets the module at once, priced from the add-on price list."
      done="Add-on added"
      submit={(reason) => setAddonAction(tenantId, moduleKey, true, { reason })}
    >
      <select
        aria-label="Module"
        value={moduleKey}
        onChange={(e) => setModuleKey(e.target.value)}
        className={selectClass}
      >
        {options.map((o) => (
          <option key={o.key} value={o.key}>
            {o.name}
          </option>
        ))}
      </select>
    </ChangeDialog>
  );
}

export function RemoveAddon({
  tenantId,
  moduleKey,
  name,
}: {
  tenantId: string;
  moduleKey: string;
  name: string;
}) {
  return (
    <ChangeDialog
      label="Remove"
      variant="ghost"
      title={`Remove ${name}?`}
      description="The business loses the module at once. Its data is kept."
      done="Add-on removed"
      submit={(reason) => setAddonAction(tenantId, moduleKey, false, { reason })}
    />
  );
}
