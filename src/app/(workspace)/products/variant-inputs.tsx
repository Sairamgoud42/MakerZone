"use client";

import type { UseFormRegisterReturn } from "react-hook-form";

import { FormField } from "@/components/forms/form-field";
import type { ProductVariantInput } from "@/modules/core";
import type { ProductVariant } from "@/modules/core/server";

/** A variant as the forms hold it: text inputs, one value per option name. */
export interface VariantDraft {
  values: string[];
  sku: string;
  barcode: string;
  purchasePrice: string;
  sellingPrice: string;
  mrp: string;
  minStock: string;
  reorderQty: string;
}
export type VariantDraftField = Exclude<keyof VariantDraft, "values">;

export function emptyVariant(optionCount: number): VariantDraft {
  return {
    values: Array.from({ length: optionCount }, () => ""),
    sku: "",
    barcode: "",
    purchasePrice: "",
    sellingPrice: "",
    mrp: "",
    minStock: "",
    reorderQty: "",
  };
}

const text = (n: number | null) => (n === null ? "" : String(n));

export function draftOf(variant: ProductVariant, names: readonly string[]): VariantDraft {
  return {
    values: names.map((name) => variant.attributes[name] ?? ""),
    sku: variant.sku,
    barcode: variant.barcode ?? "",
    purchasePrice: text(variant.purchasePrice),
    sellingPrice: String(variant.sellingPrice),
    mrp: text(variant.mrp),
    minStock: text(variant.minStock),
    reorderQty: text(variant.reorderQty),
  };
}

/** "Size, Colour" → ["Size", "Colour"] (trimmed, blanks dropped). */
export function optionNames(input: string): string[] {
  return input
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
}

/** The option names a product's variants use ([] for a simple product). */
export function optionNamesOf(variants: readonly ProductVariant[]): string[] {
  return Object.keys(variants[0]?.attributes ?? {});
}

/** What the schemas take; blanks become "not set" there. */
export function toVariantInput(
  draft: VariantDraft,
  names: readonly string[],
): Record<keyof ProductVariantInput, unknown> {
  return {
    attributes: Object.fromEntries(names.map((name, i) => [name, draft.values[i] ?? ""])),
    sku: draft.sku,
    barcode: draft.barcode,
    purchasePrice: draft.purchasePrice,
    sellingPrice: draft.sellingPrice,
    mrp: draft.mrp,
    minStock: draft.minStock,
    reorderQty: draft.reorderQty,
  };
}

/** The inputs of one variant: its option values, codes, prices and reorder level. */
export function VariantInputs({
  names,
  currencySymbol,
  field,
  value,
  errors,
  skuHint = "Leave empty for the next free code.",
}: {
  names: readonly string[];
  currencySymbol: string;
  field: (name: VariantDraftField) => UseFormRegisterReturn;
  value: (index: number) => UseFormRegisterReturn;
  errors: Partial<Record<VariantDraftField | `values.${number}`, string | undefined>>;
  skuHint?: string;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {names.map((name, i) => (
        <FormField key={`${name}-${i}`} label={name} error={errors[`values.${i}`]} {...value(i)} />
      ))}
      <FormField label="SKU" hint={skuHint} error={errors.sku} {...field("sku")} />
      <FormField
        label="Barcode (optional)"
        hint="The code on the pack, e.g. 8901234567890."
        error={errors.barcode}
        {...field("barcode")}
      />
      <FormField
        label={`Selling price (${currencySymbol})`}
        inputMode="decimal"
        error={errors.sellingPrice}
        {...field("sellingPrice")}
      />
      <FormField
        label={`MRP (${currencySymbol}, optional)`}
        inputMode="decimal"
        hint="Printed on the pack; never sold above it."
        error={errors.mrp}
        {...field("mrp")}
      />
      <FormField
        label={`Purchase price (${currencySymbol}, optional)`}
        inputMode="decimal"
        error={errors.purchasePrice}
        {...field("purchasePrice")}
      />
      <FormField
        label="Reorder level (optional)"
        inputMode="decimal"
        hint="Low on stock at or below this."
        error={errors.minStock}
        {...field("minStock")}
      />
      <FormField
        label="Reorder quantity (optional)"
        inputMode="decimal"
        hint="How much to order then."
        error={errors.reorderQty}
        {...field("reorderQty")}
      />
    </div>
  );
}
