/**
 * Database errors of the crm functions → AppError. The functions raise
 * readable lower-case messages ("body: write the note"); they are shown as
 * sentences.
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
  MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
};

const FIELDS: NonNullable<DatabaseErrorOptions["fields"]> = {
  tags_name_key: { path: "name", message: "There's already a tag with that name." },
  tags_name_format: { path: "name", message: "Use up to 40 characters, without commas." },
  customer_groups_name_key: { path: "name", message: "There's already a group with that name." },
  customer_notes_body_length: { path: "body", message: "Write the note (up to 2000 characters)." },
};

export function crmError(error: DatabaseError): AppError {
  return toAppErrorFromDatabase(error, { fields: FIELDS, codes: BASE });
}
