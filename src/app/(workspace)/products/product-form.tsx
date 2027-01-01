"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { useFieldArray, useForm, useWatch, type FieldPath } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PRODUCT_UNITS, createProductSchema, unitLabel } from "@/modules/core";
import type { Product } from "@/modules/core/server";

import { createProductAction, updateProductAction } from "./actions";
import {
  emptyVariant,
  optionNames,
  toVariantInput,
  VariantInputs,
  type VariantDraft,
  type VariantDraftField,
} from "./variant-inputs";

interface ProductValues {
  name: string;
  brand: string;
  categoryId: string;
  unit: string;
  hsnCode: string;
  taxRateId: string;
  priceIncludesTax: "" | "yes" | "no";
  description: string;
  /** New products only: "Size, Colour"; empty for a simple product. */
  options: string;
  variants: VariantDraft[];
}

const PRODUCT_FIELDS = new Set([
  "name",
  "brand",
  "categoryId",
  "unit",
  "hsnCode",
  "taxRateId",
  "priceIncludesTax",
  "description",
]);

const UNIT_OPTIONS = Object.keys(PRODUCT_UNITS).map((code) => ({
  value: code,
  label: unitLabel(code),
}));

/**
 * Add (product = null) a product with its variants, or edit a product's own
 * fields (its variants have their own section). The server checks it all again.
 */
export function ProductForm({
  product,
  categories,
  taxRates,
  pricesIncludeTax,
  currencySymbol,
  readOnly = false,
}: {
  product: Product | null;
  /** Select options, subcategories labelled with their category. */
  categories: { value: string; label: string }[];
  /** Active tax rates (plus the product's current one), labelled. */
  taxRates: { id: string; label: string }[];
  /** The business default, for the "Business default" option's label. */
  pricesIncludeTax: boolean;
  currencySymbol: string;
  readOnly?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [variantsError, setVariantsError] = useState<string | null>(null);
  const form = useForm<ProductValues>({
    defaultValues: {
      name: product?.name ?? "",
      brand: product?.brand ?? "",
      categoryId: product?.categoryId ?? "",
      unit: product?.unit ?? "PCS",
      hsnCode: product?.hsnCode ?? "",
      taxRateId: product?.taxRateId ?? "",
      priceIncludesTax:
        product?.priceIncludesTax == null ? "" : product.priceIncludesTax ? "yes" : "no",
      description: product?.description ?? "",
      options: "",
      variants: [emptyVariant(0)],
    },
  });
  const { errors, isDirty } = form.formState;
  const variants = useFieldArray({ control: form.control, name: "variants" });
  const names = optionNames(useWatch({ control: form.control, name: "options" }));

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      setVariantsError(null);
      const { options, variants: drafts, priceIncludesTax, ...rest } = values;
      const fields = {
        ...rest,
        priceIncludesTax: priceIncludesTax === "" ? null : priceIncludesTax === "yes",
      };
      if (product) {
        const result = await updateProductAction(product.id, fields);
        if (!result.ok) {
          applyActionError(form, result.error);
          return;
        }
        toast.success("Product saved.");
        form.reset(values);
        return;
      }

      // New: check here first, so each variant's errors show on its own inputs.
      const optionList = optionNames(options);
      const rows = optionList.length === 0 ? drafts.slice(0, 1) : drafts;
      const payload = { ...fields, variants: rows.map((d) => toVariantInput(d, optionList)) };
      const parsed = createProductSchema.safeParse(payload);
      if (!parsed.success) {
        for (const problem of parsed.error.issues) {
          const [first, index, key] = problem.path.map(String);
          if (first === "variants" && index !== undefined && key && key !== "attributes") {
            form.setError(`variants.${Number(index)}.${key}` as FieldPath<ProductValues>, {
              message: problem.message,
            });
          } else if (first === "variants") {
            setVariantsError(problem.message);
          } else if (PRODUCT_FIELDS.has(first)) {
            form.setError(first as FieldPath<ProductValues>, { message: problem.message });
          } else {
            form.setError("root.server", { message: problem.message });
          }
        }
        return;
      }
      const result = await createProductAction(payload);
      if (!result.ok) applyActionError(form, result.error);
    }),
  );

  const variantErrors = (index: number) => {
    const e = errors.variants?.[index];
    const out: Partial<Record<VariantDraftField | `values.${number}`, string>> = {};
    for (const key of [
      "sku",
      "barcode",
      "purchasePrice",
      "sellingPrice",
      "mrp",
      "minStock",
      "reorderQty",
    ] as const) {
      if (e?.[key]?.message) out[key] = e[key].message;
    }
    return out;
  };

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <FormError message={errors.root?.server?.message} />
      <fieldset disabled={readOnly || pending} className="flex flex-col gap-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Name" error={errors.name?.message} {...form.register("name")} />
          <FormField
            label="Brand (optional)"
            error={errors.brand?.message}
            {...form.register("brand")}
          />
          <SelectField
            label="Category"
            options={categories}
            error={errors.categoryId?.message}
            {...form.register("categoryId")}
          />
          <SelectField
            label="Unit"
            hint="How it is counted: the GST unit code."
            options={UNIT_OPTIONS}
            error={errors.unit?.message}
            {...form.register("unit")}
          />
          <FormField
            label="HSN code (optional)"
            inputMode="numeric"
            hint="Printed on GST invoices, e.g. 3305 for hair care."
            error={errors.hsnCode?.message}
            {...form.register("hsnCode")}
          />
          <SelectField
            label="Tax rate"
            hint={taxRates.length === 0 ? "Add tax rates under Settings → Tax." : undefined}
            options={[
              { value: "", label: "No tax" },
              ...taxRates.map((r) => ({ value: r.id, label: r.label })),
            ]}
            error={errors.taxRateId?.message}
            {...form.register("taxRateId")}
          />
          <SelectField
            label="Prices"
            options={[
              {
                value: "",
                label: `Business default (${pricesIncludeTax ? "include" : "exclude"} tax)`,
              },
              { value: "yes", label: "Include tax" },
              { value: "no", label: "Exclude tax" },
            ]}
            error={errors.priceIncludesTax?.message}
            {...form.register("priceIncludesTax")}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="product-description">Description (optional)</Label>
          <Textarea
            id="product-description"
            rows={3}
            aria-invalid={errors.description ? true : undefined}
            {...form.register("description")}
          />
          {errors.description && (
            <p className="text-sm text-destructive">{errors.description.message}</p>
          )}
        </div>

        {!product && (
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 text-sm font-medium">Variants</legend>
            <FormField
              label="Options (optional)"
              placeholder="Size, Colour"
              hint="For a product sold in sizes or colours: up to 3 option names, separated by commas. Leave empty for a simple product."
              {...form.register("options")}
            />
            {(names.length === 0 ? variants.fields.slice(0, 1) : variants.fields).map(
              (row, index) => (
                <div key={row.id} className="flex flex-col gap-3 rounded-xl border bg-card p-3">
                  {names.length > 0 && (
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium">Variant {index + 1}</span>
                      {variants.fields.length > 1 && (
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Remove variant ${index + 1}`}
                          onClick={() => variants.remove(index)}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      )}
                    </div>
                  )}
                  <VariantInputs
                    names={names}
                    currencySymbol={currencySymbol}
                    field={(key) => form.register(`variants.${index}.${key}`)}
                    value={(i) => form.register(`variants.${index}.values.${i}`)}
                    errors={variantErrors(index)}
                  />
                </div>
              ),
            )}
            {names.length > 0 && (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={variants.fields.length >= 100}
                  onClick={() => variants.append(emptyVariant(names.length))}
                >
                  <Plus aria-hidden />
                  Add variant
                </Button>
              </div>
            )}
            {variantsError && (
              <p role="alert" className="text-sm text-destructive">
                {variantsError}
              </p>
            )}
          </fieldset>
        )}

        {!readOnly && (
          <div>
            <Button type="submit" disabled={pending || (product !== null && !isDirty)}>
              {pending ? "Saving…" : product ? "Save changes" : "Add product"}
            </Button>
          </div>
        )}
      </fieldset>
    </form>
  );
}
