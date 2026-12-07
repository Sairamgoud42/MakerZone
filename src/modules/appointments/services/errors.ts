/**
 * Database errors of the appointments functions → AppError. The functions
 * raise readable lower-case messages ("item 1: choose a service of this
 * business"); they are shown as sentences.
 */
import "server-only";

import { AppError } from "@/lib/errors";
import {
  toAppErrorFromDatabase,
  type DatabaseError,
  type DatabaseErrorOptions,
} from "@/lib/supabase/errors";

export const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

const BASE: NonNullable<DatabaseErrorOptions["codes"]> = {
  "22023": (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message), cause: e }),
  P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message), cause: e }),
  "42501": (e) =>
    new AppError("FORBIDDEN", {
      message: /own branches/.test(e.message)
        ? "You can only change staff who work at your branches."
        : /all branches/.test(e.message)
          ? "This needs access to all branches."
          : /^you can't/.test(e.message)
            ? sentence(e.message)
            : undefined,
      cause: e,
    }),
  MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
};

/** The shared mapping, plus any constraint fields or codes of one service. */
export function appointmentsError(
  error: DatabaseError,
  extra: DatabaseErrorOptions = {},
): AppError {
  return toAppErrorFromDatabase(error, {
    fields: extra.fields,
    codes: { ...BASE, ...extra.codes },
  });
}
