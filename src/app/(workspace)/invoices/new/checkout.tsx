"use client";

import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  changeDue,
  formatMoney,
  parseAmount,
  parsePaymentOption,
  paymentOption,
  resolvePayments,
  type BillState,
  type MembershipBalance,
  type PaymentMethod,
} from "@/modules/core";
import type { TaxResult } from "@/modules/core/server";

import { DiscountInput } from "./bill-lines";

export interface PaymentRow {
  method: PaymentMethod;
  /** With the method membership: which of the customer's. */
  customerMembershipId?: string;
  /** Blank on the last row: whatever is left of the total. */
  amount: string;
  reference: string;
}

export const FIRST_PAYMENT: PaymentRow[] = [{ method: "cash", amount: "", reference: "" }];

const SMALL = "h-8 text-sm";

/** The payments as the server will resolve them against `total`. */
function resolved(rows: readonly PaymentRow[], total: number) {
  return resolvePayments(
    total,
    rows.map((r) => {
      const amount = parseAmount(r.amount);
      return {
        method: r.method,
        customerMembershipId: r.customerMembershipId,
        amount: amount !== null && Number.isFinite(amount) ? amount : undefined,
      };
    }),
  );
}

function Totals({ result, currency }: { result: TaxResult; currency: string }) {
  const money = (n: number) => formatMoney(n, currency);
  const rows: [string, string][] = [["Items", money(result.grossTotal)]];
  if (result.discountTotal > 0) {
    rows.push([`Discount (${result.discountPercent}%)`, `−${money(result.discountTotal)}`]);
  }
  if (result.docType === "tax_invoice") {
    rows.push(["Taxable value", money(result.subtotal)]);
    if (result.supply === "inter") rows.push(["IGST", money(result.igstTotal)]);
    else rows.push(["CGST", money(result.cgstTotal)], ["SGST", money(result.sgstTotal)]);
    if (result.cessTotal > 0) rows.push(["Cess", money(result.cessTotal)]);
  }
  if (result.roundOff !== 0) rows.push(["Round-off", money(result.roundOff)]);
  return (
    <dl className="grid grid-cols-2 gap-y-1 text-sm tabular-nums">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-right">{value}</dd>
        </div>
      ))}
      <dt className="border-t pt-2 text-base font-semibold">Total</dt>
      <dd className="border-t pt-2 text-right text-base font-semibold">
        {money(result.grandTotal)}
      </dd>
      {result.docType === "bill_of_supply" && (
        <dd className="col-span-2 text-xs text-muted-foreground">
          Bill of supply: this branch has no GSTIN, so no GST is charged.
        </dd>
      )}
    </dl>
  );
}

export function Checkout({
  bill,
  result,
  updating,
  previewError,
  currency,
  approval,
  canTakePayment,
  payLater,
  payments,
  balances,
  cashGiven,
  problem,
  error,
  pending,
  onBill,
  onPayLater,
  onPayments,
  onCashGiven,
  onCharge,
}: {
  bill: BillState;
  result: TaxResult | undefined;
  updating: boolean;
  previewError: string | null;
  currency: string;
  /** Set when the discount needs a manager's approval code. */
  approval: { limit: number | null; message: string | null } | null;
  canTakePayment: boolean;
  payLater: boolean;
  payments: readonly PaymentRow[];
  /** The customer's memberships with a balance to pay from. */
  balances: readonly MembershipBalance[];
  cashGiven: string;
  problem: string | null;
  error: string | null;
  pending: boolean;
  onBill: (patch: Partial<BillState>) => void;
  onPayLater: (payLater: boolean) => void;
  onPayments: (rows: PaymentRow[]) => void;
  onCashGiven: (value: string) => void;
  onCharge: () => void;
}) {
  const money = (n: number) => formatMoney(n, currency);
  const total = result?.grandTotal;
  const paying = canTakePayment && !payLater && total !== undefined && total > 0;
  const parts = paying ? resolved(payments, total) : [];
  const cash = parts.filter((p) => p.method === "cash").reduce((sum, p) => sum + p.amount, 0);
  const change = cash > 0 ? changeDue(cashGiven, cash) : null;
  const explicit = payments.reduce((sum, r) => sum + (parseAmount(r.amount) || 0), 0);
  const rest = total === undefined ? null : Math.round((total - explicit) * 100) / 100;

  const setRow = (i: number, patch: Partial<PaymentRow>) =>
    onPayments(payments.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  /** Paying from a balance that is less than what's due leaves the rest for another payment. */
  const choose = (i: number, value: string) => {
    const option = parsePaymentOption(value);
    const row = { ...payments[i], customerMembershipId: undefined, ...option };
    const held = balances.find((b) => b.id === option.customerMembershipId);
    const isRest = i === payments.length - 1 && !row.amount.trim();
    const due = isRest ? rest : parseAmount(row.amount);
    const short = held !== undefined && due !== null && held.balance < due;
    const rows = payments.map((r, j) =>
      j === i ? (short ? { ...row, amount: held.balance.toFixed(2) } : row) : r,
    );
    onPayments(
      short && isRest && rows.length < 10
        ? [...rows, { method: "cash", amount: "", reference: "" }]
        : rows,
    );
  };
  const paidFrom = parts.filter((p) => p.customerMembershipId);
  const overdrawn = balances.find(
    (b) =>
      Math.round(
        paidFrom
          .filter((p) => p.customerMembershipId === b.id)
          .reduce((sum, p) => sum + p.amount * 100, 0),
      ) > Math.round(b.balance * 100),
  );
  const membershipProblem =
    paidFrom.length > 0 && bill.lines.some((l) => l.membershipId)
      ? "A membership can't be paid for from a membership."
      : overdrawn
        ? `${overdrawn.name} has only ${money(overdrawn.balance)} left.`
        : null;
  const split = () => {
    // The open "rest" row gets what's left, and the new last row takes over as the rest.
    const last = payments.length - 1;
    const filled = payments.map((r, j) =>
      j === last && !r.amount.trim() && rest !== null && rest > 0
        ? { ...r, amount: rest.toFixed(2) }
        : r,
    );
    onPayments([...filled, { method: "upi", amount: "", reference: "" }]);
  };

  const takesPayment = canTakePayment && !payLater && total !== 0;
  const label = pending
    ? "Saving…"
    : !takesPayment
      ? "Save bill"
      : total === undefined
        ? "Charge"
        : `Charge ${money(total)}`;

  return (
    <section aria-label="Checkout" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-muted-foreground">Bill discount</span>
        <DiscountInput
          label="Bill discount"
          kind={bill.discountKind}
          value={bill.discount}
          currency={currency}
          onChange={(patch) => onBill(patch)}
        />
      </div>

      {approval && (
        <div className="flex flex-col gap-1.5 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
          <label htmlFor="approval-code" className="font-medium">
            Manager&apos;s approval code
          </label>
          <Input
            id="approval-code"
            autoComplete="off"
            placeholder="ABCD-EFGH"
            value={bill.approvalCode}
            onChange={(e) => onBill({ approvalCode: e.target.value.toUpperCase() })}
            className={`${SMALL} font-mono tracking-wider uppercase`}
          />
          <p className="text-xs text-muted-foreground">
            {approval.message ??
              `Discounts above ${approval.limit}% need a manager's approval. A manager can create a code under Invoices → Approve a discount.`}
          </p>
        </div>
      )}

      <div aria-live="polite" className="relative">
        {result ? (
          <div className={updating ? "opacity-60 transition-opacity" : undefined}>
            <Totals result={result} currency={currency} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {previewError ?? problem ?? (updating ? "Working out the total…" : "")}
          </p>
        )}
        {result && previewError && <p className="mt-2 text-sm text-destructive">{previewError}</p>}
      </div>

      <details className="text-sm" open={Boolean(bill.notes)}>
        <summary className="cursor-pointer text-muted-foreground">Note on the bill</summary>
        <Textarea
          aria-label="Note on the bill"
          maxLength={1000}
          rows={2}
          value={bill.notes}
          onChange={(e) => onBill({ notes: e.target.value })}
          className="mt-2"
        />
      </details>

      {canTakePayment && (
        <div className="flex flex-col gap-2 text-sm">
          <div
            role="radiogroup"
            aria-label="Payment"
            className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
          >
            {[
              { value: false, text: "Paid now" },
              { value: true, text: "Pay later" },
            ].map((o) => (
              <button
                key={o.text}
                type="button"
                role="radio"
                aria-checked={payLater === o.value}
                onClick={() => onPayLater(o.value)}
                className="rounded-md py-1.5 aria-checked:bg-background aria-checked:font-medium aria-checked:shadow-xs"
              >
                {o.text}
              </button>
            ))}
          </div>
          {!payLater && (
            <>
              {payments.map((row, i) => {
                const isRest = i === payments.length - 1 && !row.amount.trim();
                return (
                  <div key={i} className="grid grid-cols-[7rem_1fr_1fr_auto] items-center gap-2">
                    <NativeSelect
                      className="w-full"
                      aria-label={`Payment ${i + 1} method`}
                      value={paymentOption(row)}
                      onChange={(e) => choose(i, e.target.value)}
                    >
                      {PAYMENT_METHODS.map((m) => (
                        <NativeSelectOption key={m} value={m}>
                          {PAYMENT_METHOD_LABELS[m]}
                        </NativeSelectOption>
                      ))}
                      {balances.map((b) => (
                        <NativeSelectOption
                          key={b.id}
                          value={paymentOption({
                            method: "membership",
                            customerMembershipId: b.id,
                          })}
                        >
                          {b.name} ({money(b.balance)} left)
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <Input
                      aria-label={`Payment ${i + 1} amount`}
                      inputMode="decimal"
                      placeholder={
                        isRest && rest !== null
                          ? `${payments.length > 1 ? "Rest" : "Full"} ${money(Math.max(rest, 0))}`
                          : "Amount"
                      }
                      value={row.amount}
                      onChange={(e) => setRow(i, { amount: e.target.value })}
                      className={SMALL}
                    />
                    <Input
                      aria-label={`Payment ${i + 1} reference`}
                      placeholder={row.method === "cash" ? "Reference" : "UPI ref / last 4"}
                      value={row.reference}
                      onChange={(e) => setRow(i, { reference: e.target.value })}
                      className={SMALL}
                    />
                    {payments.length > 1 ? (
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Remove payment ${i + 1}`}
                        onClick={() => onPayments(payments.filter((_, j) => j !== i))}
                      >
                        ×
                      </Button>
                    ) : (
                      <span />
                    )}
                  </div>
                );
              })}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={payments.length >= 10 || rest === null || rest <= 0}
                  onClick={split}
                >
                  Split payment
                </Button>
                {cash > 0 && (
                  <label className="flex items-center gap-2">
                    <span className="text-muted-foreground">Cash given</span>
                    <Input
                      inputMode="decimal"
                      value={cashGiven}
                      onChange={(e) => onCashGiven(e.target.value)}
                      className={`${SMALL} w-24`}
                    />
                  </label>
                )}
              </div>
              {change !== null && (
                <p className={change < 0 ? "text-destructive" : "font-medium"}>
                  {change < 0 ? `${money(-change)} short` : `Change to return: ${money(change)}`}
                </p>
              )}
              {membershipProblem && <p className="text-destructive">{membershipProblem}</p>}
              {rest !== null && rest < 0 && (
                <p className="text-destructive">
                  The payments are {money(-rest)} more than the total.
                </p>
              )}
            </>
          )}
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/50 p-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}

      <Button
        type="button"
        size="lg"
        className="h-11 text-base"
        disabled={
          pending ||
          problem !== null ||
          membershipProblem !== null ||
          (rest !== null && rest < 0 && paying)
        }
        onClick={onCharge}
      >
        {label}
      </Button>
    </section>
  );
}
