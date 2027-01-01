"use client";

import { Plus, Trash2 } from "lucide-react";
import { useMemo, useState, useTransition } from "react";
import { useFieldArray, useForm, useWatch, type FieldPath } from "react-hook-form";
import { toast } from "sonner";

import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { SearchInput } from "@/components/shared/search-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney } from "@/modules/core";
import {
  PURCHASE_ORDER_MAX_LINES,
  createPurchaseOrderSchema,
  estimatePurchaseOrder,
  supplyFor,
  updatePurchaseOrderSchema,
} from "@/modules/inventory";

import { createPurchaseOrderAction, updatePurchaseOrderAction } from "./actions";

export interface OrderItemOption {
  variantId: string;
  label: string;
  /** SKU, brand and unit, for finding and showing it. */
  detail: string;
  barcode: string | null;
  unit: string;
  purchasePrice: number | null;
  taxRateId: string | null;
}

export interface OrderFormOptions {
  suppliers: { id: string; label: string; gstin: string | null; stateCode: string | null }[];
  warehouses: { id: string; label: string; branchId: string }[];
  /** Branch id → GST state code. */
  branchStates: Record<string, string | null>;
  items: OrderItemOption[];
  taxRates: { id: string; name: string; rate: number; cessRate: number }[];
  currency: string;
  currencySymbol: string;
}

export interface OrderFormValues {
  supplierId: string;
  warehouseId: string;
  orderDate: string;
  expectedDate: string;
  notes: string;
  lines: { variantId: string; quantity: string; unitCost: string; taxRateId: string }[];
}

const MATCHES_SHOWN = 8;
const KNOWN_PATH =
  /^(supplierId|warehouseId|orderDate|expectedDate|notes|lines\.\d+\.(quantity|unitCost|taxRateId|variantId))$/;

const toNumber = (value: string) => {
  const n = Number(value.replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
};

/**
 * A purchase order: the supplier, the warehouse the goods go to, the dates and
 * the items with quantity, cost and GST rate. The totals are an estimate as
 * you type; the database works them out again when it saves.
 */
export function PurchaseOrderForm({
  options,
  initial,
  orderId,
  lockedBranchId,
}: {
  options: OrderFormOptions;
  initial: OrderFormValues;
  /** Editing this draft (else a new order). */
  orderId?: string;
  /** A draft keeps its branch: only that branch's warehouses. */
  lockedBranchId?: string;
}) {
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState("");
  const form = useForm<OrderFormValues>({ defaultValues: initial });
  const { errors } = form.formState;
  const lines = useFieldArray({ control: form.control, name: "lines" });
  const chosen = useWatch({ control: form.control, name: "lines" });
  const supplierId = useWatch({ control: form.control, name: "supplierId" });
  const warehouseId = useWatch({ control: form.control, name: "warehouseId" });

  const warehouses = lockedBranchId
    ? options.warehouses.filter((w) => w.branchId === lockedBranchId)
    : options.warehouses;
  const byId = useMemo(() => new Map(options.items.map((i) => [i.variantId, i])), [options.items]);
  const rates = useMemo(() => new Map(options.taxRates.map((r) => [r.id, r])), [options.taxRates]);
  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return [];
    const taken = new Set(chosen.map((l) => l.variantId));
    return options.items
      .filter(
        (i) =>
          !taken.has(i.variantId) &&
          (`${i.label} ${i.detail}`.toLowerCase().includes(term) || i.barcode === search.trim()),
      )
      .slice(0, MATCHES_SHOWN);
  }, [options.items, search, chosen]);

  const supplier = options.suppliers.find((s) => s.id === supplierId);
  const branchId = options.warehouses.find((w) => w.id === warehouseId)?.branchId;
  const supply = supplier
    ? supplyFor(supplier, branchId ? (options.branchStates[branchId] ?? null) : null)
    : null;
  const estimate = estimatePurchaseOrder(
    chosen.map((l) => {
      const rate = l.taxRateId ? rates.get(l.taxRateId) : undefined;
      const item = byId.get(l.variantId);
      return {
        quantity: toNumber(l.quantity),
        unitCost: l.unitCost.trim() ? toNumber(l.unitCost) : (item?.purchasePrice ?? 0),
        taxRate: rate?.rate ?? 0,
        cessRate: rate?.cessRate ?? 0,
      };
    }),
    supply,
  );
  const money = (n: number) => formatMoney(n, options.currency);

  const add = (item: OrderItemOption) => {
    lines.append({
      variantId: item.variantId,
      quantity: "",
      unitCost: "",
      taxRateId: item.taxRateId && rates.has(item.taxRateId) ? item.taxRateId : "",
    });
    setSearch("");
  };

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const payload = {
        supplierId: values.supplierId,
        warehouseId: values.warehouseId,
        orderDate: values.orderDate,
        expectedDate: values.expectedDate,
        notes: values.notes,
        lines: values.lines.map((l) => ({
          variantId: l.variantId,
          quantity: l.quantity,
          unitCost: l.unitCost,
          taxRateId: l.taxRateId,
        })),
      };
      const show = (path: string, message: string) => {
        const target = path.endsWith(".variantId")
          ? path.replace(/\.variantId$/, ".quantity")
          : path;
        form.setError(
          (KNOWN_PATH.test(path) ? target : "root.server") as FieldPath<OrderFormValues>,
          {
            message,
          },
        );
      };
      const parsed = (orderId ? updatePurchaseOrderSchema : createPurchaseOrderSchema).safeParse(
        payload,
      );
      if (!parsed.success) {
        for (const problem of parsed.error.issues) show(problem.path.join("."), problem.message);
        return;
      }
      const result = orderId
        ? await updatePurchaseOrderAction(orderId, parsed.data)
        : await createPurchaseOrderAction(parsed.data);
      if (result.ok) {
        if (orderId) toast.success("Purchase order saved.");
        return;
      }
      const issues = result.error.issues ?? [];
      if (issues.length === 0) form.setError("root.server", { message: result.error.message });
      for (const issue of issues) show(issue.path, issue.message);
    }),
  );

  const supplyNote =
    supply === "inter"
      ? "From another state: IGST."
      : supply === "intra"
        ? "From the same state: CGST + SGST."
        : supplier
          ? "This supplier has no GSTIN: no GST."
          : null;

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2">
        <SelectField
          label="Supplier"
          options={[
            { value: "", label: "Choose a supplier" },
            ...options.suppliers.map((s) => ({ value: s.id, label: s.label })),
          ]}
          error={errors.supplierId?.message}
          hint={supplyNote ?? undefined}
          {...form.register("supplierId")}
        />
        <SelectField
          label="Deliver to"
          options={warehouses.map((w) => ({ value: w.id, label: w.label }))}
          error={errors.warehouseId?.message}
          {...form.register("warehouseId")}
        />
        <FormField
          label="Order date"
          type="date"
          error={errors.orderDate?.message}
          {...form.register("orderDate")}
        />
        <FormField
          label="Expected by"
          type="date"
          hint="Optional"
          error={errors.expectedDate?.message}
          {...form.register("expectedDate")}
        />
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="po-notes">Notes</Label>
          <Textarea
            id="po-notes"
            rows={2}
            placeholder="Optional: delivery instructions, terms"
            aria-invalid={errors.notes ? true : undefined}
            {...form.register("notes")}
          />
          {errors.notes && <p className="text-sm text-destructive">{errors.notes.message}</p>}
        </div>
      </div>

      <div className="flex flex-col gap-2 rounded-xl border bg-card p-4">
        <Label htmlFor="po-search">Add an item</Label>
        <SearchInput
          id="po-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (matches[0]) add(matches[0]);
          }}
          placeholder="Name, SKU or barcode"
          aria-label="Find an item to order"
          disabled={lines.fields.length >= PURCHASE_ORDER_MAX_LINES}
        />
        {search.trim() && (
          <ul className="flex flex-col divide-y rounded-lg border">
            {matches.length === 0 ? (
              <li className="px-3 py-2 text-sm text-muted-foreground">No item matches.</li>
            ) : (
              matches.map((m) => (
                <li key={m.variantId}>
                  <button
                    type="button"
                    onClick={() => add(m)}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
                  >
                    <Plus aria-hidden className="size-4 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{m.label}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {m.detail}
                      </span>
                    </span>
                  </button>
                </li>
              ))
            )}
          </ul>
        )}
      </div>

      {lines.fields.length > 0 && (
        <ul className="flex flex-col divide-y rounded-xl border bg-card">
          {lines.fields.map((field, index) => {
            const item = byId.get(field.variantId);
            const lineErrors = errors.lines?.[index];
            const line = estimate.lines[index];
            return (
              <li
                key={field.id}
                className="grid items-start gap-2 px-4 py-3 sm:grid-cols-[1fr_7rem_8rem_9rem_7rem_auto]"
              >
                <div className="min-w-0">
                  <p className="font-medium">{item?.label ?? "Item"}</p>
                  <p className="truncate text-xs text-muted-foreground">{item?.detail}</p>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`qty-${field.id}`} className="text-xs">
                    Quantity{item ? ` (${item.unit})` : ""}
                  </Label>
                  <Input
                    id={`qty-${field.id}`}
                    inputMode="decimal"
                    aria-invalid={lineErrors?.quantity ? true : undefined}
                    {...form.register(`lines.${index}.quantity`)}
                  />
                  {lineErrors?.quantity && (
                    <p className="text-xs text-destructive">{lineErrors.quantity.message}</p>
                  )}
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`cost-${field.id}`} className="text-xs">
                    Cost each ({options.currencySymbol})
                  </Label>
                  <Input
                    id={`cost-${field.id}`}
                    inputMode="decimal"
                    placeholder={item?.purchasePrice != null ? String(item.purchasePrice) : "0"}
                    aria-invalid={lineErrors?.unitCost ? true : undefined}
                    {...form.register(`lines.${index}.unitCost`)}
                  />
                  {lineErrors?.unitCost && (
                    <p className="text-xs text-destructive">{lineErrors.unitCost.message}</p>
                  )}
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`gst-${field.id}`} className="text-xs">
                    GST
                  </Label>
                  <select
                    id={`gst-${field.id}`}
                    className="h-9 rounded-md border bg-background px-2 text-sm"
                    aria-invalid={lineErrors?.taxRateId ? true : undefined}
                    {...form.register(`lines.${index}.taxRateId`)}
                  >
                    <option value="">No GST</option>
                    {options.taxRates.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                  {lineErrors?.taxRateId && (
                    <p className="text-xs text-destructive">{lineErrors.taxRateId.message}</p>
                  )}
                </div>
                <div className="flex flex-col gap-1 text-right text-sm sm:pt-5">
                  <span className="font-medium tabular-nums">{money(line?.total ?? 0)}</span>
                  {(line?.tax ?? 0) > 0 && (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      incl. {money(line?.tax ?? 0)} GST
                    </span>
                  )}
                </div>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  className="sm:mt-5"
                  aria-label={`Remove ${item?.label ?? "item"}`}
                  onClick={() => lines.remove(index)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      {lines.fields.length > 0 && (
        <dl className="ml-auto grid w-full max-w-xs grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Subtotal</dt>
          <dd className="text-right tabular-nums">{money(estimate.subtotal)}</dd>
          {supply === "intra" && (
            <>
              <dt className="text-muted-foreground">CGST</dt>
              <dd className="text-right tabular-nums">{money(estimate.cgst)}</dd>
              <dt className="text-muted-foreground">SGST</dt>
              <dd className="text-right tabular-nums">{money(estimate.sgst)}</dd>
            </>
          )}
          {supply === "inter" && (
            <>
              <dt className="text-muted-foreground">IGST</dt>
              <dd className="text-right tabular-nums">{money(estimate.igst)}</dd>
            </>
          )}
          {estimate.cess > 0 && (
            <>
              <dt className="text-muted-foreground">Cess</dt>
              <dd className="text-right tabular-nums">{money(estimate.cess)}</dd>
            </>
          )}
          <dt className="font-medium">Total</dt>
          <dd className="text-right font-medium tabular-nums">{money(estimate.total)}</dd>
        </dl>
      )}

      <FormError message={errors.root?.server?.message ?? errors.lines?.message} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {lines.fields.length} of up to {PURCHASE_ORDER_MAX_LINES} items. A blank cost uses the
          item&apos;s purchase price.
        </p>
        <Button type="submit" disabled={pending || lines.fields.length === 0}>
          {orderId ? "Save changes" : "Save as draft"}
        </Button>
      </div>
    </form>
  );
}
