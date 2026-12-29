import type { CSSProperties } from "react";

/**
 * Tenant branding → CSS variables.
 *
 * globals.css defines a platform default `--brand` / `--brand-foreground`, and
 * `--primary` points at them. Applying `brandStyle(tenant.primaryColour)` to a
 * wrapper element re-colours every primary action inside it, in light and dark
 * themes, without any per-component code.
 *
 * Colours come from tenant input (tenant_branding.colours), so they are
 * validated here and anything invalid falls back to the platform default.
 */

const HEX_COLOUR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

const LIGHT_TEXT = "#fafafa";
const DARK_TEXT = "#171717";

export function isHexColour(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOUR.test(value);
}

/** Expands `#abc` to `#aabbcc` and lower-cases (the stored form). Assumes a valid hex colour. */
export function normaliseHex(hex: string): string {
  const body = hex.slice(1).toLowerCase();
  return body.length === 3
    ? `#${body
        .split("")
        .map((c) => c + c)
        .join("")}`
    : `#${body}`;
}

/** WCAG 2.x relative luminance of an sRGB hex colour (0 = black, 1 = white). */
function relativeLuminance(hex: string): number {
  const body = normaliseHex(hex).slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const channel = parseInt(body.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: number, b: number): number {
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

/** Picks light or dark text, whichever contrasts more with the background. */
export function readableForeground(backgroundHex: string): string {
  const bg = relativeLuminance(backgroundHex);
  const onLight = contrastRatio(bg, relativeLuminance(LIGHT_TEXT));
  const onDark = contrastRatio(bg, relativeLuminance(DARK_TEXT));
  return onLight >= onDark ? LIGHT_TEXT : DARK_TEXT;
}

/**
 * Inline style that applies a tenant brand colour to a subtree.
 * Returns `undefined` (keep platform default) for missing or invalid input.
 */
export function brandStyle(primaryColour: string | null | undefined): CSSProperties | undefined {
  if (!isHexColour(primaryColour)) return undefined;
  const brand = normaliseHex(primaryColour);
  return {
    "--brand": brand,
    "--brand-foreground": readableForeground(brand),
    // :root has already resolved its --primary to the platform colour, and children
    // inherit that value, so point it at the brand again here.
    "--primary": "var(--brand)",
    "--primary-foreground": "var(--brand-foreground)",
  } as CSSProperties;
}
