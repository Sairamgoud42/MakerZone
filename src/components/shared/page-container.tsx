import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

const WIDTH = {
  /** Forms and single records. */
  narrow: "max-w-3xl",
  default: "max-w-6xl",
  /** Calendars and wide tables. */
  wide: "max-w-none",
} as const;

/** The page's column: one width scale and one padding for every page. */
export function PageContainer({
  width = "default",
  className,
  ...props
}: ComponentProps<"div"> & { width?: keyof typeof WIDTH }) {
  return (
    <div
      className={cn(
        "mx-auto flex w-full min-w-0 flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-8",
        WIDTH[width],
        className,
      )}
      {...props}
    />
  );
}
