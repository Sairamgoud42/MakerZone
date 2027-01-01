"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMoney, formatQuantity, variantLabel } from "@/modules/core";
import type { ProductVariant } from "@/modules/core/server";

import { addVariantAction, deleteVariantAction, updateVariantAction } from "../actions";
import {
  draftOf,
  emptyVariant,
  optionNamesOf,
  toVariantInput,
  VariantInputs,
  type VariantDraft,
  type VariantDraftField,
} from "../variant-inputs";

type DialogValues = VariantDraft & {
  /** Adding a second variant to a simple product: its option name… */
  optionName: string;
  /** …and the value of the variant it already has. */
  existingValue: string;
};

const FIELDS: VariantDraftField[] = [
  "sku",
  "barcode",
  "purchasePrice",
  "sellingPrice",
  "mrp",
  "minStock",
  "reorderQty",
];

/** Add a variant (variant = null) or change one. */
function VariantDialog({
  productId,
  variants,
  variant,
  currencySymbol,
  open,
  onOpenChange,
}: {
  productId: string;
  variants: ProductVariant[];
  variant: ProductVariant | null;
  currencySymbol: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [pending, startTransition] = useTransition();
  const names = optionNamesOf(variants);
  // One variant without options: this one and the new one each need a value.
  const firstOption = variant === null && names.length === 0;
  const form = useForm<DialogValues>({
    defaultValues: {
      ...(variant ? draftOf(variant, names) : emptyVariant(names.length)),
      optionName: "",
      existingValue: "",
    },
  });
  const { errors } = form.formState;
  const optionName = useWatch({ control: form.control, name: "optionName" }).trim();

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      if (firstOption && (!values.optionName.trim() || !values.existingValue.trim())) {
        if (!values.optionName.trim()) {
          form.setError("optionName", { message: "Name the option, e.g. Size." });
        }
        if (!values.existingValue.trim()) {
          form.setError("existingValue", { message: "Give the current variant its value." });
        }
        return;
      }
      const list = firstOption ? [optionName] : names;
      const input = toVariantInput(values, list);
      const result = variant
        ? await updateVariantAction(productId, variant.id, {
            ...input,
            ...(names.length === 0 ? { attributes: undefined } : {}),
          })
        : await addVariantAction(
            productId,
            input,
            firstOption ? { [list[0]]: values.existingValue } : undefined,
          );
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      toast.success(variant ? "Variant saved." : "Variant added.");
      onOpenChange(false);
      form.reset();
    }),
  );

  const fieldErrors: Partial<Record<VariantDraftField | `values.${number}`, string>> = {};
  for (const key of FIELDS) {
    const message = errors[key]?.message;
    if (message) fieldErrors[key] = message;
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{variant ? "Change variant" : "Add a variant"}</DialogTitle>
          <DialogDescription>
            {firstOption
              ? "This product has one variant. Name the option they differ in (e.g. Size) and give the current one its value too."
              : "Its own SKU, barcode, prices and reorder level."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <FormError message={errors.root?.server?.message} />
          <fieldset disabled={pending} className="flex flex-col gap-4">
            {firstOption && (
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField
                  label="Option name"
                  placeholder="Size"
                  error={errors.optionName?.message}
                  {...form.register("optionName")}
                />
                <FormField
                  label={`${optionName || "Option"} of ${variants[0]?.sku ?? "the current variant"}`}
                  placeholder="250 ml"
                  error={errors.existingValue?.message}
                  {...form.register("existingValue")}
                />
              </div>
            )}
            <VariantInputs
              names={firstOption ? [`${optionName || "Option"} of this variant`] : names}
              currencySymbol={currencySymbol}
              field={(key) => form.register(key)}
              value={(i) => form.register(`values.${i}`)}
              errors={fieldErrors}
              skuHint={variant ? "Its code in your shop." : "Leave empty for the next free code."}
            />
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : variant ? "Save" : "Add variant"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A product's variants: codes, prices and reorder levels, each changed on its own. */
export function VariantList({
  productId,
  variants,
  currency,
  currencySymbol,
  canEdit,
}: {
  productId: string;
  variants: ProductVariant[];
  currency: string;
  currencySymbol: string;
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState<ProductVariant | "new" | null>(null);
  const money = (n: number | null) => (n === null ? "—" : formatMoney(n, currency));

  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr className="border-b">
              <th className="px-3 py-2 font-medium">Variant</th>
              <th className="px-3 py-2 font-medium">SKU</th>
              <th className="px-3 py-2 font-medium">Barcode</th>
              <th className="px-3 py-2 text-right font-medium">Price</th>
              <th className="px-3 py-2 text-right font-medium">MRP</th>
              <th className="px-3 py-2 text-right font-medium">Purchase</th>
              <th className="px-3 py-2 text-right font-medium">Reorder at</th>
              {canEdit && (
                <th className="px-3 py-2">
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y">
            {variants.map((v) => (
              <tr key={v.id}>
                <td className="px-3 py-2">{variantLabel(v.attributes) || "Standard"}</td>
                <td className="px-3 py-2 font-mono text-xs">{v.sku}</td>
                <td className="px-3 py-2 font-mono text-xs">{v.barcode ?? "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(v.sellingPrice)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(v.mrp)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(v.purchasePrice)}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {v.minStock === null ? "—" : formatQuantity(v.minStock)}
                  {v.reorderQty !== null && (
                    <span className="block text-xs text-muted-foreground">
                      order {formatQuantity(v.reorderQty)}
                    </span>
                  )}
                </td>
                {canEdit && (
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1">
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Change ${v.sku}`}
                        onClick={() => setEditing(v)}
                      >
                        <Pencil aria-hidden />
                      </Button>
                      {variants.length > 1 && (
                        <ConfirmDialog
                          title={`Remove ${v.sku}?`}
                          description="This variant leaves the catalogue. Its SKU and barcode can be used again."
                          confirmLabel="Remove"
                          destructive
                          onConfirm={async () => {
                            const result = await deleteVariantAction(productId, v.id);
                            if (!result.ok) toast.error(result.error.message);
                            else toast.success("Variant removed.");
                          }}
                          trigger={
                            <Button
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              aria-label={`Remove ${v.sku}`}
                            >
                              <Trash2 aria-hidden />
                            </Button>
                          }
                        />
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={variants.length >= 100}
            onClick={() => setEditing("new")}
          >
            <Plus aria-hidden />
            Add variant
          </Button>
        </div>
      )}
      {editing !== null && (
        <VariantDialog
          key={editing === "new" ? "new" : editing.id}
          productId={productId}
          variants={variants}
          variant={editing === "new" ? null : editing}
          currencySymbol={currencySymbol}
          open
          onOpenChange={(open) => !open && setEditing(null)}
        />
      )}
    </div>
  );
}
