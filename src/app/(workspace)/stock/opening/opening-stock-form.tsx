"use client";

import { Plus, Trash2 } from "lucide-react";
import { useMemo, useState, useTransition } from "react";
import { useFieldArray, useForm, useWatch, type FieldPath } from "react-hook-form";

import { FormError } from "@/components/forms/form-error";
import { SelectField } from "@/components/forms/select-field";
import { SearchInput } from "@/components/shared/search-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { OPENING_STOCK_MAX_LINES, openingStockSchema } from "@/modules/inventory";

import { recordOpeningStockAction } from "../actions";

export interface CountableItem {
  variantId: string;
  label: string;
  /** SKU, brand and unit, for finding and showing it. */
  detail: string;
  barcode: string | null;
  unit: string;
  purchasePrice: number | null;
}

interface Values {
  warehouseId: string;
  note: string;
  lines: { variantId: string; quantity: string; unitCost: string }[];
}

const MATCHES_SHOWN = 8;

/**
 * Count what a warehouse holds: pick a warehouse, find each item by name, SKU
 * or barcode, and enter the quantity and what each cost (blank: its purchase
 * price). Items already counted at the warehouse can't be added again.
 */
export function OpeningStockForm({
  warehouses,
  items,
  counted,
  currencySymbol,
}: {
  warehouses: { id: string; label: string }[];
  items: CountableItem[];
  /** Warehouse id → variants already counted (or moved) there. */
  counted: Record<string, string[]>;
  currencySymbol: string;
}) {
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState("");
  const form = useForm<Values>({
    defaultValues: { warehouseId: warehouses[0]?.id ?? "", note: "", lines: [] },
  });
  const { errors } = form.formState;
  const lines = useFieldArray({ control: form.control, name: "lines" });
  const warehouseId = useWatch({ control: form.control, name: "warehouseId" });
  const chosen = useWatch({ control: form.control, name: "lines" });

  const byId = useMemo(() => new Map(items.map((i) => [i.variantId, i])), [items]);
  const here = useMemo(() => new Set(counted[warehouseId] ?? []), [counted, warehouseId]);
  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return [];
    const taken = new Set(chosen.map((l) => l.variantId));
    return items
      .filter(
        (i) =>
          !taken.has(i.variantId) &&
          (`${i.label} ${i.detail}`.toLowerCase().includes(term) || i.barcode === search.trim()),
      )
      .slice(0, MATCHES_SHOWN);
  }, [items, search, chosen]);

  const add = (item: CountableItem) => {
    if (here.has(item.variantId)) return;
    lines.append({ variantId: item.variantId, quantity: "", unitCost: "" });
    setSearch("");
  };

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const payload = {
        warehouseId: values.warehouseId,
        note: values.note,
        lines: values.lines.map((l) => ({
          variantId: l.variantId,
          quantity: l.quantity,
          unitCost: l.unitCost,
        })),
      };
      const show = (path: string, message: string) => {
        const known = /^(warehouseId|note|lines\.\d+\.(quantity|unitCost|variantId))$/.test(path);
        const target = path.endsWith(".variantId")
          ? path.replace(/\.variantId$/, ".quantity")
          : path;
        form.setError((known ? target : "root.server") as FieldPath<Values>, { message });
      };
      const parsed = openingStockSchema.safeParse(payload);
      if (!parsed.success) {
        for (const problem of parsed.error.issues) show(problem.path.join("."), problem.message);
        return;
      }
      const result = await recordOpeningStockAction(parsed.data);
      if (result.ok) return;
      const issues = result.error.issues ?? [];
      if (issues.length === 0) form.setError("root.server", { message: result.error.message });
      for (const issue of issues) show(issue.path, issue.message);
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2">
        <SelectField
          label="Warehouse"
          options={warehouses.map((w) => ({ value: w.id, label: w.label }))}
          error={errors.warehouseId?.message}
          {...form.register("warehouseId")}
        />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="opening-note">Note</Label>
          <Textarea
            id="opening-note"
            rows={1}
            placeholder="Optional: Stock count on 1 April"
            aria-invalid={errors.note ? true : undefined}
            {...form.register("note")}
          />
          {errors.note && <p className="text-sm text-destructive">{errors.note.message}</p>}
        </div>
      </div>

      <div className="flex flex-col gap-2 rounded-xl border bg-card p-4">
        <Label htmlFor="opening-search">Add an item</Label>
        <SearchInput
          id="opening-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            const first = matches.find((m) => !here.has(m.variantId));
            if (first) add(first);
          }}
          placeholder="Name, SKU or barcode"
          aria-label="Find an item to count"
          disabled={lines.fields.length >= OPENING_STOCK_MAX_LINES}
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
                    disabled={here.has(m.variantId)}
                    onClick={() => add(m)}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <Plus aria-hidden className="size-4 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{m.label}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {here.has(m.variantId) ? "Already counted at this warehouse" : m.detail}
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
            const clash = here.has(field.variantId);
            return (
              <li
                key={field.id}
                className="grid items-start gap-2 px-4 py-3 sm:grid-cols-[1fr_9rem_9rem_auto]"
              >
                <div className="min-w-0">
                  <p className="font-medium">{item?.label ?? "Item"}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {clash ? "Already counted at this warehouse: remove it" : item?.detail}
                  </p>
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
                    Cost each ({currencySymbol})
                  </Label>
                  <Input
                    id={`cost-${field.id}`}
                    inputMode="decimal"
                    placeholder={
                      item?.purchasePrice !== null && item ? String(item.purchasePrice) : "0"
                    }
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
          {lines.fields.length} of up to {OPENING_STOCK_MAX_LINES} items. A blank cost uses the
          item&apos;s purchase price.
        </p>
        <Button type="submit" disabled={pending || lines.fields.length === 0}>
          Record opening stock
        </Button>
      </div>
    </form>
  );
}
