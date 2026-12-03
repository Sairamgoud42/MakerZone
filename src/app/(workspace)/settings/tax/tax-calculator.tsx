"use client";

import { useState, useTransition } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { GST_STATES, describeTaxRate, formatMoney } from "@/modules/core";
import type { TaxRate, TaxResult } from "@/modules/core/server";

import { calculateTaxAction } from "./actions";

export interface CalculatorBranch {
  id: string;
  name: string;
  stateCode: string | null;
  registered: boolean;
}

interface LineValues {
  unitPrice: string;
  qty: string;
  discount: string;
  taxRateId: string;
  priceIncludesTax: "" | "yes" | "no";
}

interface CalculatorValues {
  branchId: string;
  placeOfSupply: string;
  lines: LineValues[];
  billDiscountKind: "amount" | "percent";
  billDiscount: string;
}

const EMPTY_LINE: LineValues = {
  unitPrice: "",
  qty: "1",
  discount: "",
  taxRateId: "",
  priceIncludesTax: "",
};

const CELL = "h-8 w-full rounded-md border border-input bg-transparent px-2 text-sm";

/** Try the GST engine on a few lines: nothing is saved. */
export function TaxCalculator({
  branches,
  rates,
  currency,
}: {
  branches: CalculatorBranch[];
  rates: TaxRate[];
  currency: string;
}) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<TaxResult | null>(null);
  const form = useForm<CalculatorValues>({
    defaultValues: {
      branchId: branches[0]?.id ?? "",
      placeOfSupply: "",
      lines: [{ ...EMPTY_LINE, taxRateId: rates[0]?.id ?? "" }],
      billDiscountKind: "percent",
      billDiscount: "",
    },
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "lines" });
  const money = (n: number) => formatMoney(n, currency);

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const response = await calculateTaxAction({
        branchId: values.branchId,
        placeOfSupply: values.placeOfSupply,
        lines: values.lines.map((l) => ({
          unitPrice: l.unitPrice,
          qty: l.qty,
          discount: l.discount,
          taxRateId: l.taxRateId,
          priceIncludesTax: l.priceIncludesTax === "" ? null : l.priceIncludesTax === "yes",
        })),
        ...(values.billDiscount.trim()
          ? {
              discount:
                values.billDiscountKind === "percent"
                  ? { percent: values.billDiscount }
                  : { amount: values.billDiscount },
            }
          : {}),
      });
      if (!response.ok) {
        setResult(null);
        applyActionError(form, response.error);
        return;
      }
      setResult(response.data);
    }),
  );

  const branchId = useWatch({ control: form.control, name: "branchId" });
  const branch = branches.find((b) => b.id === branchId);
  const stateOptions = [
    { value: "", label: "Same state as the branch" },
    ...GST_STATES.map((s) => ({ value: s.code, label: `${s.code} · ${s.name}` })),
  ];

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormError message={form.formState.errors.root?.server?.message} />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          label="Branch"
          options={branches.map((b) => ({
            value: b.id,
            label: b.registered ? b.name : `${b.name} (no GSTIN)`,
          }))}
          {...form.register("branchId")}
        />
        <SelectField
          label="Customer's state (place of supply)"
          options={stateOptions}
          {...form.register("placeOfSupply")}
        />
      </div>
      {branch && !branch.registered && (
        <p className="text-sm text-muted-foreground">
          This branch has no GSTIN, so it can&apos;t charge GST: you get a bill of supply.
        </p>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-sm">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="pb-1 font-medium">Price</th>
              <th className="pb-1 font-medium">Qty</th>
              <th className="pb-1 font-medium">Discount</th>
              <th className="pb-1 font-medium">Tax rate</th>
              <th className="pb-1 font-medium">Price includes tax</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {fields.map((field, i) => (
              <tr key={field.id}>
                <td className="py-1 pr-2">
                  <input
                    aria-label={`Line ${i + 1} price`}
                    inputMode="decimal"
                    className={CELL}
                    {...form.register(`lines.${i}.unitPrice`)}
                  />
                </td>
                <td className="py-1 pr-2">
                  <input
                    aria-label={`Line ${i + 1} quantity`}
                    inputMode="decimal"
                    className={CELL}
                    {...form.register(`lines.${i}.qty`)}
                  />
                </td>
                <td className="py-1 pr-2">
                  <input
                    aria-label={`Line ${i + 1} discount`}
                    inputMode="decimal"
                    className={CELL}
                    {...form.register(`lines.${i}.discount`)}
                  />
                </td>
                <td className="py-1 pr-2">
                  <select
                    aria-label={`Line ${i + 1} tax rate`}
                    className={CELL}
                    {...form.register(`lines.${i}.taxRateId`)}
                  >
                    <option value="">No tax</option>
                    {rates.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({describeTaxRate(r)})
                      </option>
                    ))}
                  </select>
                </td>
                <td className="py-1 pr-2">
                  <select
                    aria-label={`Line ${i + 1} price includes tax`}
                    className={CELL}
                    {...form.register(`lines.${i}.priceIncludesTax`)}
                  >
                    <option value="">Business default</option>
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                  </select>
                </td>
                <td className="py-1">
                  {fields.length > 1 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove line ${i + 1}`}
                      onClick={() => remove(i)}
                    >
                      ×
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Bill discount</span>
        <input
          aria-label="Bill discount"
          inputMode="decimal"
          placeholder="None"
          className="h-8 w-24 rounded-md border border-input bg-transparent px-2"
          {...form.register("billDiscount")}
        />
        <select
          aria-label="Bill discount as"
          className="h-8 rounded-md border border-input bg-transparent px-2"
          {...form.register("billDiscountKind")}
        >
          <option value="percent">%</option>
          <option value="amount">{currency}</option>
        </select>
      </div>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => append({ ...EMPTY_LINE })}>
          Add a line
        </Button>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Calculating…" : "Calculate"}
        </Button>
      </div>

      {result && (
        <div className="flex flex-col gap-2 rounded-lg border p-4 text-sm" aria-live="polite">
          <p className="font-medium">
            {result.docType === "tax_invoice"
              ? `Tax invoice · ${result.supply === "inter" ? "IGST (other state)" : "CGST + SGST (same state)"}`
              : "Bill of supply · no GST"}
          </p>
          <table className="w-full text-right tabular-nums">
            <thead className="text-muted-foreground">
              <tr>
                <th className="text-left font-medium">Line</th>
                <th className="font-medium">Taxable</th>
                {result.supply === "inter" ? (
                  <th className="font-medium">IGST</th>
                ) : (
                  <>
                    <th className="font-medium">CGST</th>
                    <th className="font-medium">SGST</th>
                  </>
                )}
                {result.cessTotal > 0 && <th className="font-medium">Cess</th>}
                <th className="font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {result.lines.map((l) => (
                <tr key={l.index}>
                  <td className="text-left">{l.index + 1}</td>
                  <td>{money(l.taxable)}</td>
                  {result.supply === "inter" ? (
                    <td>{money(l.igst)}</td>
                  ) : (
                    <>
                      <td>{money(l.cgst)}</td>
                      <td>{money(l.sgst)}</td>
                    </>
                  )}
                  {result.cessTotal > 0 && <td>{money(l.cess)}</td>}
                  <td>{money(l.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="ml-auto grid grid-cols-2 gap-x-6 gap-y-1 text-right tabular-nums">
            {result.discountTotal > 0 && (
              <>
                <dt className="text-muted-foreground">Discount ({result.discountPercent}%)</dt>
                <dd>{money(-result.discountTotal)}</dd>
              </>
            )}
            <dt className="text-muted-foreground">Taxable value</dt>
            <dd>{money(result.subtotal)}</dd>
            <dt className="text-muted-foreground">Tax</dt>
            <dd>{money(result.taxTotal)}</dd>
            {result.roundOff !== 0 && (
              <>
                <dt className="text-muted-foreground">Round-off</dt>
                <dd>{money(result.roundOff)}</dd>
              </>
            )}
            <dt className="font-medium">Total</dt>
            <dd className="font-medium">{money(result.grandTotal)}</dd>
          </dl>
        </div>
      )}
    </form>
  );
}
