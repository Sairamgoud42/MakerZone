/**
 * Notification template rendering (§8.F). Pure, so it is easy to test.
 *
 * Templates are plain text with {{variable}} placeholders. Variables come from
 * the notification's payload plus the business branding. Unknown variables
 * render as empty text. HTML email output escapes every value; there is no
 * way for a template or payload to inject markup (§18.3: no custom HTML).
 */
import { emailHtml } from "@/services/email/html";

export interface Template {
  subject: string;
  body: string;
}

export interface Branding {
  businessName?: string | null;
  primaryColour?: string | null;
  /** The logo's absolute URL (Task 12.5), shown above the name. */
  logoUrl?: string | null;
}

export type Variables = Readonly<Record<string, unknown>>;

const PLACEHOLDER = /\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/gi;

export function renderText(template: string, variables: Variables): string {
  return template.replace(PLACEHOLDER, (_, name: string) => {
    // Own keys only: never constructor, __proto__ or other inherited properties.
    const value = Object.hasOwn(variables, name) ? variables[name] : undefined;
    return value === undefined || value === null ? "" : String(value);
  });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const URL_PATTERN = /\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g;

/** Escaped text with http(s) links made clickable. */
function linkify(text: string): string {
  let html = "";
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    html += escapeHtml(text.slice(last, match.index));
    const url = escapeHtml(match[0]);
    html += `<a href="${url}" style="color:inherit">${url}</a>`;
    last = match.index + match[0].length;
  }
  return html + escapeHtml(text.slice(last));
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export function renderEmail(
  template: Template,
  variables: Variables,
  branding: Branding = {},
  /** A last line in small print, e.g. a marketing email's unsubscribe link (Task 12.8). */
  footer?: string,
): RenderedEmail {
  const subject = renderText(template.subject, variables)
    .replace(/[\r\n]+/g, " ")
    .trim();
  const body = renderText(template.body, variables);
  const text = footer ? `${body}\n\n--\n${footer}` : body;
  const paragraphs =
    body
      .split(/\n{2,}/)
      .map((p) => `<p style="margin:0 0 16px">${linkify(p).replaceAll("\n", "<br>")}</p>`)
      .join("") +
    (footer
      ? `<p style="margin:24px 0 0;font-size:12px;line-height:1.5;color:#6b7280">${linkify(footer)}</p>`
      : "");
  const html = emailHtml(
    { name: branding.businessName, colour: branding.primaryColour, logoUrl: branding.logoUrl },
    paragraphs,
  );
  return { subject, text, html };
}

export interface RenderedMessage {
  /** The body with its variables filled in: what the recipient reads. */
  text: string;
  /**
   * Each variable the body uses, once, in order of first use, with its value.
   * SMS templates take them by name; WhatsApp's take them as {{1}}, {{2}}, ….
   */
  parameters: { name: string; value: string }[];
}

/** An SMS or WhatsApp message: plain text, no subject. */
export function renderMessage(template: Template, variables: Variables): RenderedMessage {
  const parameters: RenderedMessage["parameters"] = [];
  const seen = new Set<string>();
  for (const [, name] of template.body.matchAll(PLACEHOLDER)) {
    if (seen.has(name)) continue;
    seen.add(name);
    parameters.push({ name, value: renderText(`{{${name}}}`, variables) });
  }
  return { text: renderText(template.body, variables), parameters };
}

export interface RenderedInApp {
  title: string;
  body: string;
  /** App-relative path, or "/" when the payload has none (never an external URL). */
  link: string;
}

export function renderInApp(template: Template, variables: Variables): RenderedInApp {
  const link = variables.link;
  return {
    title: renderText(template.subject, variables).slice(0, 200),
    body: renderText(template.body, variables),
    link: typeof link === "string" && /^\/([^/\\].*)?$/.test(link) ? link : "/",
  };
}
