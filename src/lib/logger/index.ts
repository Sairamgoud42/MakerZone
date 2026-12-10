/**
 * Structured logger (requirements §8.O): one JSON object per line on stdout,
 * which Vercel collects. Every line written during a request carries
 * `request_id`, `route`, `method` and, once known, `tenant_id` / `user_id`.
 *
 *   import { logger } from "@/lib/logger";
 *   logger.info("invoice issued", { invoice_id: id });
 *   logger.error("payment webhook failed", { err });
 *
 * Use snake_case field names. Never log secrets or personal data on purpose;
 * keys such as `password`, `token`, `authorization` and `cookie` are redacted anyway.
 *
 * `error` means someone should look: each error line also goes to Sentry (see
 * report()). Use `warn` for failures that fix themselves, such as a retry.
 */
import "server-only";

import * as Sentry from "@sentry/nextjs";

import { serverEnv } from "@/lib/env/server";

import { getRequestContext } from "./context";
import { sanitizeFields } from "./serialize";

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  /** A logger that adds `fields` to every line, e.g. `logger.child({ module: "billing" })`. */
  child(fields: LogFields): Logger;
}

const LEVEL_RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const minRank = LEVEL_RANK[serverEnv.LOG_LEVEL];
// Readable lines in `next dev`; JSON everywhere else (production, CI, tests).
const pretty = serverEnv.NODE_ENV === "development";

function contextFields(): LogFields {
  const ctx = getRequestContext();
  if (!ctx) return {};
  return {
    request_id: ctx.requestId,
    method: ctx.method,
    route: ctx.route,
    tenant_id: ctx.tenantId,
    user_id: ctx.userId,
  };
}

function withoutUndefined(fields: LogFields): LogFields {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
}

function formatPretty(level: LogLevel, message: string, fields: LogFields): string {
  const { err, ...rest } = fields as LogFields & { err?: { stack?: string; message?: string } };
  const time = new Date().toISOString().slice(11, 23);
  const pairs = Object.entries(rest)
    .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join(" ");
  const line = `${time} ${level.toUpperCase().padEnd(5)} ${message}${pairs ? `  ${pairs}` : ""}`;
  const errText = err ? `\n${err.stack ?? err.message ?? JSON.stringify(err)}` : "";
  return line + errText;
}

// Fields that become Sentry tags (searchable, usable in alert rules).
const TAG_FIELDS = new Set(["request_id", "method", "route", "tenant_id", "error_code"]);

/**
 * Sends an error line to Sentry (a no-op until NEXT_PUBLIC_SENTRY_DSN is set).
 * `err`, if it is an Error, becomes the exception, so Sentry groups by its stack;
 * otherwise the message is the event. Tags: the message as `log`, the request,
 * the business. user_id is left out: tenant_id is the only identifier Sentry
 * gets (§26). The line's other fields (already redacted) go along as context.
 */
function report(message: string, err: unknown, data: LogFields): void {
  const tags: Record<string, string> = { log: message.slice(0, 200) };
  const context: LogFields = {};
  for (const [key, value] of Object.entries(data)) {
    if (key === "user_id") continue;
    if (TAG_FIELDS.has(key)) tags[key] = String(value);
    else if (!(key === "err" && err instanceof Error)) context[key] = value;
  }

  if (err instanceof Error) {
    Sentry.captureException(err, { tags, contexts: { log: context } });
  } else {
    Sentry.captureMessage(message, { level: "error", tags, contexts: { log: context } });
  }
}

function write(level: LogLevel, message: string, bound: LogFields, fields?: LogFields): void {
  if (LEVEL_RANK[level] < minRank) return;
  const raw = { ...contextFields(), ...bound, ...fields };
  const data = withoutUndefined(sanitizeFields(raw));
  const line = pretty
    ? formatPretty(level, message, data)
    : JSON.stringify({ level, time: new Date().toISOString(), msg: message, ...data });

  // Separate streams so the platform tags the level (stderr for warn/error).
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);

  if (level === "error") report(message, raw.err, data);
}

function createLogger(bound: LogFields): Logger {
  return {
    debug: (message, fields) => write("debug", message, bound, fields),
    info: (message, fields) => write("info", message, bound, fields),
    warn: (message, fields) => write("warn", message, bound, fields),
    error: (message, fields) => write("error", message, bound, fields),
    child: (fields) => createLogger({ ...bound, ...fields }),
  };
}

export const logger: Logger = createLogger({});

export {
  getRequestContext,
  runWithRequestContext,
  updateRequestContext,
  type RequestContext,
} from "./context";
