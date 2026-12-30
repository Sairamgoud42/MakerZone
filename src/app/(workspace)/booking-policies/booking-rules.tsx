"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/http/action-result";
import {
  DEPOSIT_HOLD_MINUTES,
  SLOT_INTERVALS,
  describeBookingPolicy,
  type BookingPolicy,
  type BookingPolicyRules,
  type DepositType,
} from "@/modules/appointments";

type Form = Record<Exclude<keyof BookingPolicyRules, "onlineBooking" | "depositType">, string> & {
  onlineBooking: boolean;
  depositType: DepositType;
};

const toForm = (rules: BookingPolicyRules): Form => ({
  minAdvanceMin: String(rules.minAdvanceMin),
  maxAdvanceDays: String(rules.maxAdvanceDays),
  cancelCutoffHours: String(rules.cancelCutoffHours),
  rescheduleCutoffHours: String(rules.rescheduleCutoffHours),
  maxReschedules: String(rules.maxReschedules),
  slotIntervalMin: String(rules.slotIntervalMin),
  reminderHours: String(rules.reminderHours),
  onlineBooking: rules.onlineBooking,
  depositType: rules.depositType,
  depositValue: rules.depositType === "none" ? "" : String(rules.depositValue),
  cancelRefundPercent: String(rules.cancelRefundPercent),
  lateCancelRefundPercent: String(rules.lateCancelRefundPercent),
  noShowRefundPercent: String(rules.noShowRefundPercent),
});

/** What is sent: no deposit value without a deposit. */
const toValues = (form: Form) =>
  form.depositType === "none" ? { ...form, depositValue: "" } : form;

const NUMBER_FIELDS: {
  key: Exclude<
    keyof BookingPolicyRules,
    "slotIntervalMin" | "onlineBooking" | "depositType" | "depositValue" | RefundField
  >;
  label: string;
  unit: string;
  max: number;
}[] = [
  { key: "minAdvanceMin", label: "Earliest online booking", unit: "minutes ahead", max: 43200 },
  { key: "maxAdvanceDays", label: "Latest online booking", unit: "days ahead", max: 365 },
  { key: "cancelCutoffHours", label: "Customers can cancel until", unit: "hours before", max: 720 },
  {
    key: "rescheduleCutoffHours",
    label: "Customers can move a booking until",
    unit: "hours before",
    max: 720,
  },
  { key: "maxReschedules", label: "Moves allowed per booking", unit: "times", max: 20 },
  {
    key: "reminderHours",
    label: "Send customers a reminder",
    unit: "hours before (0: none)",
    max: 168,
  },
];

type RefundField = "cancelRefundPercent" | "lateCancelRefundPercent" | "noShowRefundPercent";

/** How much of a paid deposit goes back (Task 10.7). */
const refundFields = (cutoffHours: string): { key: RefundField; label: string }[] => [
  {
    key: "cancelRefundPercent",
    label:
      Number(cutoffHours) > 0
        ? `Cancelled at least ${cutoffHours} hours before`
        : "Cancelled before it starts",
  },
  ...(Number(cutoffHours) > 0
    ? [{ key: "lateCancelRefundPercent" as const, label: "Cancelled later" }]
    : []),
  { key: "noShowRefundPercent", label: "Didn't turn up (no-show)" },
];

function problemsOf(result: Extract<ActionResult, { ok: false }>): string {
  const issues = result.error.issues ?? [];
  return issues.length > 0 ? issues.map((i) => i.message).join(" ") : result.error.message;
}

/** The rules as a form. */
function RulesForm({
  id,
  initial,
  pending,
  submitLabel,
  paymentsConnected,
  onSubmit,
  children,
}: {
  id: string;
  initial: BookingPolicyRules;
  pending: boolean;
  submitLabel: string;
  /** Deposits need the business's Razorpay account (Task 10.6). */
  paymentsConnected: boolean;
  onSubmit: (values: Form) => void;
  children?: React.ReactNode;
}) {
  const [form, setForm] = useState<Form>(() => toForm(initial));
  // Without an account a deposit can only be turned off.
  const depositLocked = !paymentsConnected && form.depositType === "none";
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(toValues(form));
      }}
      className="flex flex-col gap-4"
    >
      <label htmlFor={`${id}-onlineBooking`} className="flex items-start gap-2 text-sm">
        <input
          id={`${id}-onlineBooking`}
          type="checkbox"
          className="mt-0.5 size-4 accent-primary"
          checked={form.onlineBooking}
          onChange={(e) => setForm((v) => ({ ...v, onlineBooking: e.target.checked }))}
        />
        <span>
          <span className="font-medium">Customers can book online</span>
          <span className="block text-muted-foreground">
            On your booking page. Online bookings arrive unconfirmed: confirm them in the calendar.
          </span>
        </span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {NUMBER_FIELDS.map((f) => (
          <div key={f.key} className="flex flex-col gap-1">
            <Label htmlFor={`${id}-${f.key}`}>{f.label}</Label>
            <div className="flex items-center gap-2">
              <Input
                id={`${id}-${f.key}`}
                type="number"
                inputMode="numeric"
                min={f.key === "maxAdvanceDays" ? 1 : 0}
                max={f.max}
                step={1}
                required
                className="w-28"
                value={form[f.key]}
                onChange={(e) => setForm((v) => ({ ...v, [f.key]: e.target.value }))}
              />
              <span className="text-sm text-muted-foreground">{f.unit}</span>
            </div>
          </div>
        ))}
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-slotIntervalMin`}>Start times every</Label>
          <NativeSelect
            id={`${id}-slotIntervalMin`}
            className="w-36"
            value={form.slotIntervalMin}
            onChange={(e) => setForm((v) => ({ ...v, slotIntervalMin: e.target.value }))}
          >
            {SLOT_INTERVALS.map((n) => (
              <NativeSelectOption key={n} value={String(n)}>
                {n} minutes
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium">Deposit for online bookings</legend>
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect
            id={`${id}-depositType`}
            aria-label="Deposit"
            className="w-44"
            disabled={depositLocked}
            value={form.depositType}
            onChange={(e) => setForm((v) => ({ ...v, depositType: e.target.value as DepositType }))}
          >
            <NativeSelectOption value="none">No deposit</NativeSelectOption>
            <NativeSelectOption value="fixed">A fixed amount</NativeSelectOption>
            <NativeSelectOption value="percent">A share of the price</NativeSelectOption>
          </NativeSelect>
          {form.depositType !== "none" && (
            <span className="flex items-center gap-2">
              <Input
                id={`${id}-depositValue`}
                aria-label={form.depositType === "fixed" ? "Deposit amount" : "Deposit percentage"}
                type="number"
                inputMode="decimal"
                min={1}
                max={form.depositType === "fixed" ? 1_000_000 : 100}
                step={form.depositType === "fixed" ? 0.01 : 1}
                required
                className="w-28"
                value={form.depositValue}
                onChange={(e) => setForm((v) => ({ ...v, depositValue: e.target.value }))}
              />
              <span className="text-sm text-muted-foreground">
                {form.depositType === "fixed" ? "(at most the price)" : "% of the price"}
              </span>
            </span>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          {paymentsConnected
            ? `Paid into your Razorpay account when booking. A booking not paid within ${DEPOSIT_HOLD_MINUTES} minutes is cancelled.`
            : "Connect your Razorpay account in Settings, Online payments, to ask for a deposit."}
        </p>
      </fieldset>
      {form.depositType !== "none" && (
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">
            Deposit refunded if the booking doesn&apos;t happen
          </legend>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {refundFields(form.cancelCutoffHours).map((f) => (
              <div key={f.key} className="flex flex-col gap-1">
                <Label htmlFor={`${id}-${f.key}`}>{f.label}</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id={`${id}-${f.key}`}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={100}
                    step={1}
                    required
                    className="w-28"
                    value={form[f.key]}
                    onChange={(e) => setForm((v) => ({ ...v, [f.key]: e.target.value }))}
                  />
                  <span className="text-sm text-muted-foreground">% refunded</span>
                </div>
              </div>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            Refunded to the customer from your Razorpay account when the booking is cancelled or
            marked a no-show. Customers see these rules before they pay; a booking keeps the rules
            it was made under.
          </p>
        </fieldset>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </Button>
        {children}
      </div>
    </form>
  );
}

function Summary({ rules }: { rules: BookingPolicyRules }) {
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
      <li>{rules.onlineBooking ? "Customers can book online." : "Online booking is off."}</li>
      {describeBookingPolicy(rules).map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/** The business's rules, then each branch: following them or with its own (Task 7.4). */
export function BookingRules({
  business,
  canEditBusiness,
  paymentsConnected,
  branches,
  onSave,
  onClear,
}: {
  business: BookingPolicy;
  canEditBusiness: boolean;
  paymentsConnected: boolean;
  branches: { id: string; name: string; own: BookingPolicy | null; canEdit: boolean }[];
  onSave: (branchId: string | null, values: unknown) => Promise<ActionResult>;
  onClear: (branchId: string) => Promise<ActionResult>;
}) {
  const [pending, startTransition] = useTransition();
  const [problem, setProblem] = useState<{ scope: string; message: string } | null>(null);
  /** Branches whose own-rules form is open before they have any. */
  const [opening, setOpening] = useState<string | null>(null);

  const save = (branchId: string | null, values: Form) => {
    const scope = branchId ?? "business";
    setProblem(null);
    startTransition(async () => {
      const result = await onSave(branchId, values);
      if (!result.ok) {
        setProblem({ scope, message: problemsOf(result) });
        return;
      }
      setOpening(null);
      toast.success("Booking rules saved.");
    });
  };
  const clear = (branchId: string) =>
    startTransition(async () => {
      const result = await onClear(branchId);
      if (result.ok) toast.success("The branch follows the business's rules again.");
      else toast.error(result.error.message);
    });
  const problemFor = (scope: string) =>
    problem?.scope === scope ? (
      <p role="alert" className="text-sm text-destructive">
        {problem.message}
      </p>
    ) : null;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>{branches.length > 1 ? "Every branch" : "Your rules"}</CardTitle>
          <CardDescription>
            {business.id === null
              ? "The built-in rules, until you change them."
              : `Version ${business.version}.`}
            {branches.length > 1 && " A branch can have its own rules instead."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {canEditBusiness ? (
            <RulesForm
              key={`business-${business.version}`}
              id="business"
              initial={business}
              pending={pending}
              submitLabel="Save rules"
              paymentsConnected={paymentsConnected}
              onSubmit={(values) => save(null, values)}
            />
          ) : (
            <Summary rules={business} />
          )}
          {problemFor("business")}
        </CardContent>
      </Card>

      {branches.length > 1 &&
        branches.map((b) => (
          <Card key={b.id}>
            <CardHeader>
              <CardTitle>{b.name}</CardTitle>
              <CardDescription>
                {b.own
                  ? `Its own rules, version ${b.own.version}.`
                  : "Follows the business's rules."}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {b.canEdit && (b.own || opening === b.id) ? (
                <RulesForm
                  key={`${b.id}-${b.own?.version ?? "new"}`}
                  id={`branch-${b.id}`}
                  initial={b.own ?? business}
                  pending={pending}
                  submitLabel={b.own ? "Save rules" : "Give it these rules"}
                  paymentsConnected={paymentsConnected}
                  onSubmit={(values) => save(b.id, values)}
                >
                  {b.own ? (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={pending}
                      onClick={() => clear(b.id)}
                    >
                      Use the business&apos;s rules
                    </Button>
                  ) : (
                    <Button type="button" variant="ghost" onClick={() => setOpening(null)}>
                      Cancel
                    </Button>
                  )}
                </RulesForm>
              ) : (
                <>
                  {b.own && <Summary rules={b.own} />}
                  {b.canEdit && (
                    <div>
                      <Button type="button" variant="outline" onClick={() => setOpening(b.id)}>
                        Set different rules
                      </Button>
                    </div>
                  )}
                </>
              )}
              {problemFor(b.id)}
            </CardContent>
          </Card>
        ))}
    </div>
  );
}
