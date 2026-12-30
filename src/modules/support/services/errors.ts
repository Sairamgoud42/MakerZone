/**
 * Database errors of the support functions → AppError. The functions raise
 * readable lower-case messages, many naming the field ("subject: use 3 to 200
 * characters"); they are shown as sentences, on that field.
 */
import "server-only";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseError } from "@/lib/supabase/errors";

const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

/** Database field → API field. */
const PATHS: Record<string, string> = { assigned_to: "assignedTo" };

export function supportError(error: DatabaseError): AppError {
  return toAppErrorFromDatabase(error, {
    codes: {
      "22023": (e) => {
        const match = /^([a-z_]+): ([\s\S]*)$/.exec(e.message);
        const message = sentence(match ? match[2] : e.message);
        if (!match) return new AppError("VALIDATION_FAILED", { message, cause: e });
        const path = PATHS[match[1]] ?? match[1];
        return new AppError("VALIDATION_FAILED", {
          message,
          details: { issues: [{ path, message }] },
          cause: e,
        });
      },
      P0002: (e) => new AppError("NOT_FOUND", { message: "Ticket not found.", cause: e }),
      // A closed ticket takes no more replies.
      MZ031: (e) => new AppError("CONFLICT", { message: sentence(e.message), cause: e }),
    },
  });
}
