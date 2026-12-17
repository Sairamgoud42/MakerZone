import Link from "next/link";
import { Suspense, type ReactNode } from "react";

import { ThemeToggle } from "@/components/theme-toggle";

import { AccountStatus } from "../_components/account-status";
import { UsageBanner } from "./_components/usage-banner";
import { WorkspaceNav } from "./_components/workspace-nav";

/**
 * The business workspace (app.<platform>): sidebar navigation that follows the
 * business's modules and the user's permissions, a top bar with the business /
 * branch switcher, and a banner when the business nears or reaches a plan
 * limit. Each page checks access itself.
 */
export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="flex items-center justify-between gap-4 border-b px-4 py-2 sm:px-6">
        <Link href="/dashboard" className="font-heading text-lg font-semibold tracking-tight">
          MakerZone
        </Link>
        <div className="flex items-center gap-2">
          <Suspense fallback={null}>
            <AccountStatus />
          </Suspense>
          <ThemeToggle />
        </div>
      </header>
      <div className="flex flex-1 flex-col md:flex-row">
        <aside className="border-b px-4 py-3 md:w-56 md:shrink-0 md:border-r md:border-b-0 md:py-6">
          <Suspense fallback={null}>
            <WorkspaceNav />
          </Suspense>
        </aside>
        <main className="flex min-w-0 flex-1 flex-col">
          <Suspense fallback={null}>
            <UsageBanner />
          </Suspense>
          {children}
        </main>
      </div>
    </div>
  );
}
