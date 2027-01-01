"use client";

import { Plus, Trash2 } from "lucide-react";
import { useMemo, useState, useTransition } from "react";
import { useFieldArray, useForm, useWatch, type FieldPath } from "react-hook-form";

import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { SearchInput } from "@/components/shared/search-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney, formatQuantity } from "@/modules/core";
import { GOODS_RECEIPT_MAX_LINES, createGoodsReceiptSchema } from "@/modules/inventory";

import { createGoodsReceiptAction } from "./actions";

export interface ReceivableItem {
  variantId: string;
  label: string;
  /** SKU, brand and unit, for finding and showing it. */
  detail: string;
  barcode: string | null;
  unit: string;
  /** The cost a blank field means: the order line's, else the purchase price. */
  defaultCost: number | null;
  /** Against an order: what is still to come. */
  remaining?: number;
}

export type ReceiptSource =
  | { kind: "order"; purchaseOrderId: string }
  | {
      kind: "direct";
      suppliers: { id: string; label: string }[];
      warehouses: { id: string; label: string }[];
    };

interface Values {
  supplierId: string;
  warehouseId: string;
  receivedDate: string;
  supplierRef: string;
  notes: string;
  lines: { variantId: string; quantity: string; unitCost: string }[];
}

const MATCHES_SHOWN = 8;
const KNOWN_PATH =
  /^(supplierId|warehouseId|receivedDate|supplierRef|notes|lines\.\d+\.(quantity|unitCost|variantId))$/;

const toNumber = (value: string) => {
  const n = Number(value.replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
};

/**
 * Record goods that arrived: against an order (its lines, with what is still
 * to come filled in; clear a line that didn't come) or directly (find each
 * item). Posting moves the stock in at once; a receipt never changes.
 */
export function GoodsReceiptForm({
  source,
  items,
  initialLines,
  today,
  currency,
  currencySymbol,
}: {
  source: ReceiptSource;
  /** Against an order: its lines; direct: every item to search. */
  items: ReceivableItem[];
  initialLines: Values["lines"];
  today: string;
  currency: string;
  currencySymbol: string;
}) {
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState("");
  const direct = source.kind === "direct" ? source : null;
  const form = useForm<Values>({
    defaultValues: {
      supplierId: "",
      warehouseId: direct?.warehouses[0]?.id ?? "",
      receivedDate: today,
      supplierRef: "",
      notes: "",
      lines: initialLines,
    },
  });
  const { errors } = form.formState;
  const lines = useFieldArray({ control: form.control, name: "lines" });
  const chosen = useWatch({ control: form.control, name: "lines" });

  const byId = useMemo(() => new Map(items.map((i) => [i.variantId, i])), [items]);
  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!direct || !term) return [];
    const taken = new Set(chosen.map((l) => l.variantId));
    return items
      .filter(
        (i) =>
          !taken.has(i.variantId) &&
          (`${i.label} ${i.detail}`.toLowerCase().includes(term) || i.barcode === search.trim()),
      )
      .slice(0, MATCHES_SHOWN);
  }, [direct, items, search, chosen]);

  const value = chosen.reduce((sum, l) => {
    const item = byId.get(l.variantId);
    const cost = l.unitCost.trim() ? toNumber(l.unitCost) : (item?.defaultCost ?? 0);
    return sum + Math.round(toNumber(l.quantity) * cost * 100) / 100;
  }, 0);
  const receiving = chosen.filter((l) => toNumber(l.quantity) > 0).length;

  const add = (item: ReceivableItem) => {
    lines.append({ variantId: item.variantId, quantity: "", unitCost: "" });
    setSearch("");
  };

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      // Against an order, a cleared line is one that didn't come. The index
      // of each line sent, to put the database's problems back on it.
      const sent = values.lines
        .map((l, index) => ({ l, index }))
        .filter(({ l }) => direct || l.quantity.trim() !== "");
      const payload = {
        ...(direct
          ? { supplierId: values.supplierId, warehouseId: values.warehouseId }
          : { purchaseOrderId: source.kind === "order" ? source.purchaseOrderId : undefined }),
        receivedDate: values.receivedDate,
        supplierRef: values.supplierRef,
        notes: values.notes,
        lines: sent.map(({ l }) => ({
          variantId: l.variantId,
          quantity: l.quantity,
          unitCost: l.unitCost,
        })),
      };
      const show = (path: string, message: string) => {
        const line = /^lines\.(\d+)\.(\w+)$/.exec(path);
        const target = line
          ? `lines.${sent[Number(line[1])]?.index ?? line[1]}.${line[2] === "variantId" ? "quantity" : line[2]}`
          : path;
        form.setError((KNOWN_PATH.test(path) ? target : "root.server") as FieldPath<Values>, {
          message,
        });
      };
      const parsed = createGoodsReceiptSchema.safeParse(payload);
      if (!parsed.success) {
        for (const problem of parsed.error.issues) show(problem.path.join("."), problem.message);
        return;
      }
      const result = await createGoodsReceiptAction(parsed.data);
      if (result.ok) return;
      const issues = result.error.issues ?? [];
      if (issues.length === 0) form.setError("root.server", { message: result.error.message });
      for (const issue of issues) show(issue.path, issue.message);
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2">
        {direct && (
          <>
            <SelectField
              label="Supplier"
              options={[
                { value: "", label: "Choose a supplier" },
                ...direct.suppliers.map((s) => ({ value: s.id, label: s.label })),
              ]}
              error={errors.supplierId?.message}
              {...form.register("supplierId")}
            />
            <SelectField
              label="Arrived at"
              options={direct.warehouses.map((w) => ({ value: w.id, label: w.label }))}
              error={errors.warehouseId?.message}
              {...form.register("warehouseId")}
            />
          </>
        )}
        <FormField
          label="Received on"
          type="date"
          max={today}
          error={errors.receivedDate?.message}
          {...form.register("receivedDate")}
        />
        <FormField
          label="Supplier's challan or bill no."
          hint="Optional"
          maxLength={60}
          error={errors.supplierRef?.message}
          {...form.register("supplierRef")}
        />
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="grn-notes">Notes</Label>
          <Textarea
            id="grn-notes"
            rows={2}
            placeholder="Optional: two cartons damaged"
            aria-invalid={errors.notes ? true : undefined}
            {...form.register("notes")}
          />
          {errors.notes && <p className="text-sm text-destructive">{errors.notes.message}</p>}
        </div>
      </div>

      {direct && (
        <div className="flex flex-col gap-2 rounded-xl border bg-card p-4">
          <Label htmlFor="grn-search">Add an item</Label>
          <SearchInput
            id="grn-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              if (matches[0]) add(matches[0]);
            }}
            placeholder="Name, SKU or barcode"
            aria-label="Find an item that arrived"
            disabled={lines.fields.length >= GOODS_RECEIPT_MAX_LINES}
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
      )}

      {lines.fields.length > 0 && (
        <ul className="flex flex-col divide-y rounded-xl border bg-card">
          {lines.fields.map((field, index) => {
            const item = byId.get(field.variantId);
            const lineErrors = errors.lines?.[index];
            return (
              <li
                key={field.id}
                className="grid items-start gap-2 px-4 py-3 sm:grid-cols-[1fr_8rem_9rem_auto]"
              >
                <div className="min-w-0">
                  <p className="font-medium">{item?.label ?? "Item"}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {item?.remaining !== undefined
                      ? `${formatQuantity(item.remaining)} ${item.unit} still to come`
                      : item?.detail}
                  </p>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`qty-${field.id}`} className="text-xs">
                    Received{item ? ` (${item.unit})` : ""}
                  </Label>
                  <Input
                    id={`qty-${field.id}`}
                    inputMode="decimal"
                    placeholder={direct ? undefined : "Didn't come"}
                    aria-invalid={lineErrors?.quantity ? true : undefined}
                    {...form.register(`lines.${index}.quantity`)}
                  />
                  {lineErrors?.quantity && (
                    <p className="text-xs text-destructive">{lineErrors.quantity.message}</p>
                  )}
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`cost-${field.id}`} className="text-xs">
                    Cost each ({currencySymbol})
                  </Label>
                  <Input
                    id={`cost-${field.id}`}
                    inputMode="decimal"
                    placeholder={item?.defaultCost != null ? String(item.defaultCost) : "0"}
                    aria-invalid={lineErrors?.unitCost ? true : undefined}
                    {...form.register(`lines.${index}.unitCost`)}
                  />
                  {lineErrors?.unitCost && (
                    <p className="text-xs text-destructive">{lineErrors.unitCost.message}</p>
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

      <FormError message={errors.root?.server?.message ?? errors.lines?.message} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {receiving} {receiving === 1 ? "item" : "items"} worth {formatMoney(value, currency)}{" "}
          before GST. A blank cost uses the {direct ? "item's purchase price" : "order's cost"}.
        </p>
        <Button type="submit" disabled={pending || lines.fields.length === 0}>
          Receive goods
        </Button>
      </div>
    </form>
  );
}
