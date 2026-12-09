/** What the dashboard and the reports share: errors and checking what the database returned. */
import "server-only";

import type { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseError } from "@/lib/supabase/errors";

const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

/** The functions' own refusals ("to: on or after from") read as sentences. */
export const reportingError = (error: DatabaseError): AppError =>
  toAppErrorFromDatabase(error, {
    codes: {
      "22023": (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message), cause: e }),
    },
  });

/** The function's result in the shape we expect, else an internal error. */
export function parseResult<S extends z.ZodType>(fn: string, schema: S, data: unknown): z.infer<S> {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error(`${fn} returned an unexpected shape`, { cause: parsed.error }),
    });
  }
  return parsed.data;
}
