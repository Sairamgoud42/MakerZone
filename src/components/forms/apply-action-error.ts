import type { FieldValues, Path, UseFormReturn } from "react-hook-form";

import type { ActionError } from "@/lib/http/action-result";

/**
 * Shows a Server Action error on a react-hook-form form: field issues on their
 * fields, everything else as the form-level ("root") error.
 */
export function applyActionError<T extends FieldValues>(
  form: UseFormReturn<T, unknown, unknown>,
  error: ActionError,
): void {
  const fieldNames = new Set(Object.keys(form.getValues()));
  let fieldErrorShown = false;

  for (const issue of error.issues ?? []) {
    if (fieldNames.has(issue.path)) {
      form.setError(issue.path as Path<T>, { type: "server", message: issue.message });
      fieldErrorShown = true;
    }
  }
  if (!fieldErrorShown) {
    form.setError("root.server", { type: error.code, message: error.message });
  }
}
