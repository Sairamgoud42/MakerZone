import { isApiError } from "@/lib/query";

/** What to tell the user: the fields' own messages for a validation failure. */
export function problem(error: Error): string {
  if (isApiError(error) && error.code === "VALIDATION_FAILED") {
    const issues = error.details?.issues as { message: string }[] | undefined;
    if (issues?.length) return issues.map((i) => i.message).join(" ");
  }
  return error.message;
}
