import { Suspense, type ReactNode } from "react";

import { AppShell } from "@/components/layouts/app-shell";
import { ThemeToggle } from "@/components/theme-toggle";
import { Skeleton } from "@/components/ui/skeleton";

import { AccountMenu, AccountSwitcher } from "../_components/account-status";
import { LegalBanner } from "./_components/legal-banner";
import { UsageBanner } from "./_components/usage-banner";
import { WorkspaceMobileNav, WorkspaceNav, WorkspaceTools } from "./_components/workspace-nav";

/**
 * The business workspace (app.<platform>): sidebar navigation that follows the
 * business's modules and the user's permissions, a top bar with the business /
 * branch switcher, search and notifications, a banner when the Terms or the
 * Privacy Policy changed since the user accepted them, and one when the
 * business nears or reaches a plan limit. Each page checks access itself.
 */
export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  const switcher = (
    <Suspense fallback={null}>
      <AccountSwitcher />
    </Suspense>
  );
  return (
    <AppShell
      home="/dashboard"
      brand="MakerZone"
      mobileNav={
        <Suspense fallback={<span className="size-8 md:hidden" />}>
          <WorkspaceMobileNav>{switcher}</WorkspaceMobileNav>
        </Suspense>
      }
      start={<div className="ml-2 hidden border-l pl-3 md:block">{switcher}</div>}
      end={
        <>
          <Suspense fallback={null}>
            <WorkspaceTools />
          </Suspense>
          <ThemeToggle />
          <Suspense fallback={<Skeleton className="size-8 rounded-lg" />}>
            <AccountMenu />
          </Suspense>
        </>
      }
      sidebar={
        <Suspense fallback={<NavSkeleton />}>
          <WorkspaceNav />
        </Suspense>
      }
    >
      <Suspense fallback={null}>
        <LegalBanner />
      </Suspense>
      <Suspense fallback={null}>
        <UsageBanner />
      </Suspense>
      {children}
    </AppShell>
  );
}

function NavSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-3 px-2.5 py-2">
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} className="h-4 w-full" />
      ))}
    </div>
  );
}
