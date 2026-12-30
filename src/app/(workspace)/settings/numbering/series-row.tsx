"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { MAX_DOCUMENT_NUMBER, formatDocumentNumber, type DocumentType } from "@/modules/core";
import type { BranchNumbering } from "@/modules/core/server";

import { saveDocumentSeriesAction } from "./actions";

interface SeriesValues {
  prefix: string;
  includeFy: boolean;
  padding: string;
  resetYearly: boolean;
}

/** One branch's numbering: shown, or edited with a live preview. */
export function SeriesRow({
  branch,
  docType,
  canEdit,
}: {
  branch: BranchNumbering;
  docType: DocumentType;
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  const form = useForm<SeriesValues>({
    defaultValues: {
      prefix: branch.prefix,
      includeFy: branch.includeFy,
      padding: String(branch.padding),
      resetYearly: branch.resetYearly,
    },
  });
  const { errors } = form.formState;
  const [prefix, includeFy, padding] = useWatch({
    control: form.control,
    name: ["prefix", "includeFy", "padding"],
  });
  const digits = Math.min(Math.max(Number(padding) || 1, 1), 10);
  const preview = formatDocumentNumber(
    { prefix: prefix.trim().toUpperCase(), includeFy, padding: digits },
    branch.financialYear,
    1,
  );

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await saveDocumentSeriesAction(branch.branchId, docType, values);
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      toast.success(`${branch.branchName} numbering saved.`);
      form.reset(values);
      setEditing(false);
    }),
  );

  return (
    <li className="flex flex-col gap-3 px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-1 basis-48 flex-col">
          <span className="font-medium">
            {branch.branchName}
            {branch.isDefault && (
              <StatusBadge tone="brand" className="ml-2">
                Default
              </StatusBadge>
            )}
          </span>
          <span className="text-xs text-muted-foreground">
            {branch.gstin ? `GSTIN ${branch.gstin}` : "No GSTIN"}
            {" · "}
            {branch.resetYearly ? "restarts every financial year" : "continues across years"}
          </span>
        </div>
        <span className="text-sm">
          Next: <span className="font-mono">{branch.nextNumber}</span>
        </span>
        {canEdit && !editing && (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            Change
          </Button>
        )}
      </div>

      {editing && (
        <form
          onSubmit={onSubmit}
          noValidate
          className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-4"
        >
          <FormError message={errors.root?.server?.message} />
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField
              label="Prefix"
              hint="Letters, digits, / or -; end with a letter, / or -."
              className="font-mono uppercase"
              error={errors.prefix?.message}
              {...form.register("prefix")}
            />
            <FormField
              label="Digits"
              inputMode="numeric"
              hint="Numbers are padded with zeros to this length."
              error={errors.padding?.message}
              {...form.register("padding")}
            />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              {...form.register("includeFy")}
            />
            <span>Include the financial year ({branch.financialYear.slice(2)})</span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              {...form.register("resetYearly")}
            />
            <span>
              Start again from 1 every financial year
              <span className="block text-muted-foreground">
                Takes effect from the next financial year.
              </span>
            </span>
          </label>
          <p className="text-sm">
            The first number of a year looks like{" "}
            <span className="font-mono font-medium">{preview}</span>{" "}
            <span
              className={
                preview.length > MAX_DOCUMENT_NUMBER ? "text-destructive" : "text-muted-foreground"
              }
            >
              ({preview.length} of {MAX_DOCUMENT_NUMBER} characters)
            </span>
          </p>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                form.reset();
                setEditing(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}
