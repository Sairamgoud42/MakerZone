import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * One option of a group as a card: a radio or checkbox with everything that
 * describes it. The whole card is the label. Input props go to the input.
 */
export function ChoiceCard({
  children,
  className,
  ...inputProps
}: Omit<ComponentProps<"input">, "type"> & {
  type: "radio" | "checkbox";
  children: ReactNode;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-lg border bg-card p-3 transition-colors hover:bg-muted/50 has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-disabled:cursor-not-allowed",
        className,
      )}
    >
      <input className="mt-0.5 size-4 shrink-0 outline-none" {...inputProps} />
      {children}
    </label>
  );
}
