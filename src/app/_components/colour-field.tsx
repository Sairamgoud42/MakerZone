"use client";

import type { ComponentProps } from "react";

import { FormField } from "@/components/forms/form-field";
import { isHexColour } from "@/lib/theme/brand";

const FALLBACK = "#7c3aed";

/**
 * A hex colour text field with a native colour picker beside it. Used by the
 * setup wizard and the branding settings page.
 */
export function ColourField({
  label,
  value,
  error,
  onPick,
  disabled,
  ...inputProps
}: Omit<ComponentProps<"input">, "value"> & {
  label: string;
  /** The current text value (watched by the parent form). */
  value: string;
  error?: string;
  onPick: (hex: string) => void;
}) {
  return (
    <div className="flex items-end gap-2">
      <div className="flex-1">
        <FormField
          label={label}
          placeholder={FALLBACK}
          error={error}
          disabled={disabled}
          {...inputProps}
        />
      </div>
      <input
        type="color"
        aria-label={`Pick the ${label.toLowerCase()}`}
        className="h-8 w-12 cursor-pointer rounded-lg border border-input bg-card p-0.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
        value={isHexColour(value) && value.length === 7 ? value : FALLBACK}
        disabled={disabled}
        onChange={(event) => onPick(event.target.value)}
      />
    </div>
  );
}
