import Link from "next/link";
import type { ReactNode } from "react";

import { BusinessMark } from "@/components/shared/business-mark";
import { Skeleton } from "@/components/ui/skeleton";
import { brandStyle } from "@/lib/theme/brand";
import { cn } from "@/lib/utils";

interface Site {
  slug: string;
  displayName: string;
  primaryColour: string | null;
  logoVersion: string | null;
}

/** A page of a business's own site: its logo and name on top, in its colour, then the page. */
export function SiteShell({
  site,
  title,
  description,
  narrow = false,
  children,
}: {
  site: Site;
  title: string;
  description?: ReactNode;
  narrow?: boolean;
  children: ReactNode;
}) {
  const width = cn("mx-auto w-full px-4 sm:px-6", narrow ? "max-w-xl" : "max-w-2xl");
  return (
    <div style={brandStyle(site.primaryColour)} className="flex flex-1 flex-col">
      <header className="border-b bg-card">
        <div className={cn(width, "flex h-14 items-center")}>
          <Link
            href="/"
            className="flex min-w-0 items-center gap-2 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <BusinessMark business={site} />
            <span className="truncate font-heading font-semibold tracking-tight">
              {site.displayName}
            </span>
          </Link>
        </div>
      </header>
      <main className={cn(width, "flex flex-1 flex-col gap-6 py-6 sm:py-10")}>
        <div className="flex flex-col gap-1">
          <h1 className="font-heading text-2xl font-semibold tracking-tight">{title}</h1>
          {description}
        </div>
        {children}
      </main>
      <footer className="border-t">
        <div className={cn(width, "flex h-12 items-center text-xs text-muted-foreground")}>
          <Link href="/privacy" className="hover:underline">
            Privacy notice
          </Link>
        </div>
      </footer>
    </div>
  );
}

/** While the business and the page load. */
export function SiteSkeleton() {
  return (
    <div
      role="status"
      className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6"
    >
      <span className="sr-only">Loading…</span>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-40 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  );
}
