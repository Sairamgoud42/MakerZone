import type { ReactNode } from "react";

/** The platform's mark and name. Not on a business's own site: that has the business's name. */
export function BrandMark({ children = "MakerZone" }: { children?: ReactNode }) {
  return (
    <span className="flex shrink-0 items-center gap-2 font-heading text-base font-semibold tracking-tight">
      <span
        aria-hidden
        className="flex size-7 items-center justify-center rounded-lg bg-primary text-sm text-primary-foreground"
      >
        M
      </span>
      <span>{children}</span>
    </span>
  );
}
