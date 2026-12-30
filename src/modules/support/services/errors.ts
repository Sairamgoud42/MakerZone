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

const HELP_PATHS: Record<string, string> = { category_id: "categoryId" };
const HELP_NOT_FOUND: Record<string, string> = {
  "article not found": "Article not found.",
  "category not found": "Category not found.",
  "question not found": "Question not found.",
};

/** Database errors of the help centre functions (Task 12.3) → AppError. */
export function helpError(error: DatabaseError): AppError {
  return toAppErrorFromDatabase(error, {
    codes: {
      "22023": (e) => {
        const match = /^([a-z_]+): ([\s\S]*)$/.exec(e.message);
        const message = sentence(match ? match[2] : e.message);
        if (!match) return new AppError("VALIDATION_FAILED", { message, cause: e });
        const path = HELP_PATHS[match[1]] ?? match[1];
        return new AppError("VALIDATION_FAILED", {
          message,
          details: { issues: [{ path, message }] },
          cause: e,
        });
      },
      P0002: (e) =>
        new AppError("NOT_FOUND", { message: HELP_NOT_FOUND[e.message] ?? "Not found.", cause: e }),
      // A category still has articles.
      MZ032: (e) => new AppError("CONFLICT", { message: sentence(e.message), cause: e }),
    },
  });
}
