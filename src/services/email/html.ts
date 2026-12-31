/**
 * The HTML frame of the emails we send (Task 12.5): the business's logo and
 * name over a bar in its colour, then the content, on a white card. Pure (no
 * server-only), so client-safe code such as the notification templates can
 * use it. Every value is escaped here or by the caller: no custom HTML from
 * businesses (§18.3).
 */
import { readableForeground } from "@/lib/theme/brand";

/** Escapes text for safe use inside HTML email bodies. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export interface EmailBrand {
  /** Shown at the top; without it the email has no header. */
  name?: string | null;
  /** "#rrggbb"; anything else falls back to near-black. */
  colour?: string | null;
  /** The logo's absolute http(s) URL (email clients load it). */
  logoUrl?: string | null;
}

const HEX = /^#[0-9a-f]{6}$/i;
const DEFAULT_COLOUR = "#111827";

/** The brand colour, or the default for a missing or invalid one. */
export function emailColour(brand: EmailBrand): string {
  return brand.colour && HEX.test(brand.colour) ? brand.colour : DEFAULT_COLOUR;
}

/** A whole email: the header (when the brand has a name), then `contentHtml`. */
export function emailHtml(brand: EmailBrand, contentHtml: string): string {
  const logo =
    brand.logoUrl && /^https?:\/\//i.test(brand.logoUrl)
      ? `<img src="${escapeHtml(brand.logoUrl)}" alt="" height="40" style="display:block;height:40px;width:auto;max-width:200px;margin:0 0 8px;border:0">`
      : "";
  const heading = brand.name
    ? `<div style="border-bottom:3px solid ${emailColour(brand)};padding-bottom:12px;margin-bottom:20px;font-weight:600;font-size:18px">${logo}${escapeHtml(brand.name)}</div>`
    : "";
  return (
    `<!doctype html><html><body style="margin:0;background:#f6f7f9">` +
    `<div style="max-width:560px;margin:0 auto;padding:24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.5;color:#111827;background:#ffffff">` +
    heading +
    contentHtml +
    `</div></body></html>`
  );
}

/** A paragraph of escaped text. */
export function emailParagraph(text: string, muted = false): string {
  const style = muted ? "margin:0 0 16px;color:#4b5563;font-size:14px" : "margin:0 0 16px";
  return `<p style="${style}">${escapeHtml(text)}</p>`;
}

/** A link styled as a button in the brand colour. */
export function emailButton(href: string, label: string, brand: EmailBrand): string {
  const colour = emailColour(brand);
  return (
    `<p style="margin:0 0 24px"><a href="${escapeHtml(href)}" style="display:inline-block;background:${colour};color:${readableForeground(colour)};padding:10px 16px;border-radius:6px;text-decoration:none;font-weight:600">` +
    `${escapeHtml(label)}</a></p>`
  );
}
