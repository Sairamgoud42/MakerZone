import Link from "next/link";
import type { ReactNode } from "react";

import { Sidebar } from "./sidebar";

/**
 * The frame of a signed-in area: a sticky top bar, a sidebar that folds to
 * icons, and the page. The parts that read the session come in as slots, each
 * in its own <Suspense>, so the frame itself is static.
 */
export function AppShell({
  home,
  brand,
  mobileNav,
  start,
  end,
  sidebar,
  children,
}: {
  /** Where the logo leads. */
  home: string;
  /** Beside the logo: "MakerZone", or with the portal's name. */
  brand: ReactNode;
  mobileNav: ReactNode;
  /** The top bar, after the logo. */
  start?: ReactNode;
  /** The top bar's right-hand side. */
  end: ReactNode;
  sidebar: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <a
        href="#main"
        className="sr-only z-50 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b bg-card px-3 sm:px-4">
        {mobileNav}
        <Link
          href={home}
          className="flex shrink-0 items-center gap-2 rounded-lg px-1 font-heading text-base font-semibold tracking-tight outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <span
            aria-hidden
            className="flex size-7 items-center justify-center rounded-lg bg-primary text-sm text-primary-foreground"
          >
            M
          </span>
          <span>{brand}</span>
        </Link>
        {start}
        <div className="ml-auto flex items-center gap-1.5">{end}</div>
      </header>
      <div className="flex flex-1">
        <Sidebar>{sidebar}</Sidebar>
        <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
          {children}
        </main>
      </div>
    </div>
  );
}
