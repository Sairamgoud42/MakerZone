"use client";

import { Minus, Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  formatMoney,
  lineProblem,
  lineTotals,
  membershipLineProblem,
  packageLineProblem,
  packageUnits,
  parseAmount,
  priceAtBranch,
  type BillAction,
  type BillLine,
  type BillLinePatch,
  type CatalogueMembership,
  type CataloguePackage,
  type CatalogueService,
  type DiscountKind,
} from "@/modules/core";
import type { TaxLineResult } from "@/modules/core/server";

const SMALL = "h-8 text-sm";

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
      <NativeSelect
        aria-label={`${label} in`}
        value={kind}
        onChange={(e) => onChange({ discountKind: e.target.value as DiscountKind })}
        className="[&>select]:rounded-l-none [&>select]:border-l-0"
      >
        <NativeSelectOption value="percent">%</NativeSelectOption>
        <NativeSelectOption value="amount">
          {currency === "INR" ? "₹" : currency}
        </NativeSelectOption>
      </NativeSelect>
    </div>
  );
}

/**
 * The bill's lines. Totals come from the engine preview (`results`, in line
 * order), so what is shown is what the invoice will say. A package is one
 * line here, with who did each of its services.
 */
export function BillLines({
  lines,
  services,
  packages,
  memberships,
  hasCustomer,
  branchId,
  staff,
  taxRates,
  results,
  currency,
  dispatch,
}: {
  lines: readonly BillLine[];
  services: ReadonlyMap<string, CatalogueService>;
  packages: ReadonlyMap<string, CataloguePackage>;
  memberships: ReadonlyMap<string, CatalogueMembership>;
  /** The bill is for a customer (a membership is sold only to one). */
  hasCustomer: boolean;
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
  // undefined: not a package, or one no longer on sale; null: not sold at this branch.
  const units = lines.map((l) => {
    const pkg = l.packageId ? packages.get(l.packageId) : undefined;
    return pkg && packageUnits(pkg, services, branchId);
  });
  const totals = lineTotals(lines, units, results);

  return (
    <ol aria-label="Bill" className="flex flex-col divide-y rounded-xl border bg-card">
      {lines.map((line, i) => {
        const service = line.serviceId ? services.get(line.serviceId) : undefined;
        const parts = units[i] ?? [];
        const membership = line.membershipId ? memberships.get(line.membershipId) : undefined;
        const problem = line.packageId
          ? packageLineProblem(line, units[i])
          : line.membershipId
            ? membershipLineProblem(line, membership, hasCustomer)
            : lineProblem(line, service, branchId);
        const update = (patch: BillLinePatch) =>
          dispatch({ type: "updateLine", key: line.key, patch });
        const qty = parseAmount(line.qty);
        const step = (delta: number) => {
          const next = (qty !== null && Number.isFinite(qty) ? qty : 1) + delta;
          if (next > 0) update({ qty: String(next) });
        };
        const label = line.description || `Item ${i + 1}`;
        const price = line.packageId
          ? (packages.get(line.packageId)?.price ?? null)
          : line.membershipId
            ? (membership?.price ?? null)
            : service
              ? priceAtBranch(service, branchId)
              : null;
        const fromCatalogue =
          line.serviceId !== null || line.packageId !== null || line.membershipId !== null;
        const total = totals[i];

        return (
          <li key={line.key} className="flex flex-col gap-2 p-3">
            <div className="flex items-start gap-2">
              {fromCatalogue ? (
                <div className="flex flex-1 flex-col text-sm">
                  <span className="font-medium">{line.description}</span>
                  {line.customerMembershipId ? (
                    <span className="text-muted-foreground">Paid for already</span>
                  ) : membership ? (
                    <span className="text-muted-foreground">{membership.summary}</span>
                  ) : (
                    price !== null && (
                      <span className="text-muted-foreground">{money(price)} each</span>
                    )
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
                {total === undefined ? "" : money(total)}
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
              {!line.membershipId && (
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
              )}
              {!fromCatalogue && taxRates.length > 0 && (
                <NativeSelect
                  aria-label={`${label} tax rate`}
                  value={line.taxRateId ?? ""}
                  onChange={(e) => update({ taxRateId: e.target.value || null })}
                >
                  <NativeSelectOption value="">No tax rate</NativeSelectOption>
                  {taxRates.map((r) => (
                    <NativeSelectOption key={r.id} value={r.id}>
                      {r.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
              {!line.packageId && staff.length > 0 && (
                <NativeSelect
                  aria-label={`${label} ${line.membershipId ? "sold by" : "done by"}`}
                  value={line.staffId ?? ""}
                  onChange={(e) => update({ staffId: e.target.value || null })}
                >
                  <NativeSelectOption value="">
                    {line.membershipId ? "Sold by…" : "Done by…"}
                  </NativeSelectOption>
                  {staff.map((s) => (
                    <NativeSelectOption key={s.id} value={s.id}>
                      {s.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
              {!line.packageId && !line.customerMembershipId && (
                <DiscountInput
                  label={`${label} discount`}
                  kind={line.discountKind}
                  value={line.discount}
                  currency={currency}
                  onChange={update}
                />
              )}
            </div>
            {parts.length > 0 && (
              <ul aria-label={`In ${label}`} className="flex flex-col gap-1 pl-3 text-sm">
                {parts.map((part, n) => (
                  <li key={n} className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">{part.name}</span>
                    {staff.length > 0 && (
                      <NativeSelect
                        aria-label={`${label}, ${n + 1}: ${part.name} done by`}
                        value={line.packageStaff[n] ?? ""}
                        onChange={(e) =>
                          update({
                            packageStaff: parts.map((_, m) =>
                              m === n ? e.target.value || null : (line.packageStaff[m] ?? null),
                            ),
                          })
                        }
                      >
                        <NativeSelectOption value="">Done by…</NativeSelectOption>
                        {staff.map((s) => (
                          <NativeSelectOption key={s.id} value={s.id}>
                            {s.name}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {problem && (fromCatalogue || line.description || line.unitPrice) && (
              <p className="text-xs text-destructive">{problem}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
