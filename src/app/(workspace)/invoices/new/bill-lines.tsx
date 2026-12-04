"use client";

import { Minus, Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  formatMoney,
  lineProblem,
  parseAmount,
  priceAtBranch,
  type BillAction,
  type BillLine,
  type CatalogueService,
  type DiscountKind,
} from "@/modules/core";
import type { TaxLineResult } from "@/modules/core/server";

const SMALL = "h-8 text-sm";
const SELECT = "h-8 rounded-md border border-input bg-transparent px-2 text-sm";

export function DiscountInput({
  label,
  kind,
  value,
  currency,
  onChange,
}: {
  label: string;
  kind: DiscountKind;
  value: string;
  currency: string;
  onChange: (patch: { discountKind?: DiscountKind; discount?: string }) => void;
}) {
  return (
    <div className="flex">
      <Input
        aria-label={label}
        inputMode="decimal"
        placeholder="Discount"
        value={value}
        onChange={(e) => onChange({ discount: e.target.value })}
        className={`${SMALL} w-24 rounded-r-none`}
      />
      <select
        aria-label={`${label} in`}
        value={kind}
        onChange={(e) => onChange({ discountKind: e.target.value as DiscountKind })}
        className={`${SELECT} rounded-l-none border-l-0`}
      >
        <option value="percent">%</option>
        <option value="amount">{currency === "INR" ? "₹" : currency}</option>
      </select>
    </div>
  );
}

/**
 * The bill's lines. Totals come from the engine preview (`results`, in line
 * order), so what is shown is what the invoice will say.
 */
export function BillLines({
  lines,
  services,
  branchId,
  staff,
  taxRates,
  results,
  currency,
  dispatch,
}: {
  lines: readonly BillLine[];
  services: ReadonlyMap<string, CatalogueService>;
  branchId: string;
  staff: readonly { id: string; name: string }[];
  taxRates: readonly { id: string; label: string }[];
  results: readonly TaxLineResult[] | undefined;
  currency: string;
  dispatch: (action: BillAction) => void;
}) {
  if (lines.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        Tap a service to add it to the bill.
      </p>
    );
  }
  const money = (n: number) => formatMoney(n, currency);

  return (
    <ol aria-label="Bill" className="flex flex-col divide-y rounded-lg border">
      {lines.map((line, i) => {
        const service = line.serviceId ? services.get(line.serviceId) : undefined;
        const problem = lineProblem(line, service, branchId);
        const update = (patch: Partial<Omit<BillLine, "key" | "serviceId">>) =>
          dispatch({ type: "updateLine", key: line.key, patch });
        const qty = parseAmount(line.qty);
        const step = (delta: number) => {
          const next = (qty !== null && Number.isFinite(qty) ? qty : 1) + delta;
          if (next > 0) update({ qty: String(next) });
        };
        const label = line.description || `Item ${i + 1}`;
        const price = service ? priceAtBranch(service, branchId) : null;

        return (
          <li key={line.key} className="flex flex-col gap-2 p-3">
            <div className="flex items-start gap-2">
              {line.serviceId ? (
                <div className="flex flex-1 flex-col text-sm">
                  <span className="font-medium">{line.description}</span>
                  {price !== null && (
                    <span className="text-muted-foreground">{money(price)} each</span>
                  )}
                </div>
              ) : (
                <div className="grid flex-1 grid-cols-[1fr_6rem] gap-2">
                  <Input
                    aria-label={`Item ${i + 1} description`}
                    placeholder="Item"
                    autoFocus={!line.description}
                    value={line.description}
                    onChange={(e) => update({ description: e.target.value })}
                    className={SMALL}
                  />
                  <Input
                    aria-label={`Item ${i + 1} price`}
                    inputMode="decimal"
                    placeholder="Price"
                    value={line.unitPrice}
                    onChange={(e) => update({ unitPrice: e.target.value })}
                    className={SMALL}
                  />
                </div>
              )}
              <span className="min-w-20 pt-1 text-right text-sm font-medium tabular-nums">
                {results?.[i] ? money(results[i].total) : ""}
              </span>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={`Remove ${label}`}
                onClick={() => dispatch({ type: "removeLine", key: line.key })}
              >
                <X aria-hidden />
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center">
                <Button
                  type="button"
                  size="icon-sm"
                  variant="outline"
                  aria-label={`One less ${label}`}
                  onClick={() => step(-1)}
                >
                  <Minus aria-hidden />
                </Button>
                <Input
                  aria-label={`${label} quantity`}
                  inputMode="decimal"
                  value={line.qty}
                  onChange={(e) => update({ qty: e.target.value })}
                  className={`${SMALL} mx-1 w-14 text-center`}
                />
                <Button
                  type="button"
                  size="icon-sm"
                  variant="outline"
                  aria-label={`One more ${label}`}
                  onClick={() => step(1)}
                >
                  <Plus aria-hidden />
                </Button>
              </div>
              {!line.serviceId && taxRates.length > 0 && (
                <select
                  aria-label={`${label} tax rate`}
                  value={line.taxRateId ?? ""}
                  onChange={(e) => update({ taxRateId: e.target.value || null })}
                  className={SELECT}
                >
                  <option value="">No tax rate</option>
                  {taxRates.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              )}
              {staff.length > 0 && (
                <select
                  aria-label={`${label} done by`}
                  value={line.staffId ?? ""}
                  onChange={(e) => update({ staffId: e.target.value || null })}
                  className={SELECT}
                >
                  <option value="">Done by…</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
              <DiscountInput
                label={`${label} discount`}
                kind={line.discountKind}
                value={line.discount}
                currency={currency}
                onChange={update}
              />
            </div>
            {problem && (line.serviceId || line.description || line.unitPrice) && (
              <p className="text-xs text-destructive">{problem}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
