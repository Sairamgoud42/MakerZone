import Link from "next/link";
import type { ReactNode } from "react";

import { BrandMark } from "@/components/shared/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";

/** The frame of pages outside the workspace with one job: sign-in, onboarding, setup. */
export function FocusShell({
  home,
  end,
  children,
}: {
  /** Where the logo leads; no link without it. */
  home?: string;
  /** The top bar's right-hand side, before the theme button. */
  end?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="flex h-14 items-center justify-between gap-3 border-b bg-card px-4 sm:px-6">
        {home ? (
          <Link
            href={home}
            className="rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <BrandMark />
          </Link>
        ) : (
          <BrandMark />
        )}
        <div className="flex items-center gap-2">
          {end}
          <ThemeToggle />
        </div>
      </header>
      {children}
    </div>
  );
}
