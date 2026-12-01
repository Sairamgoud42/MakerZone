import Link from "next/link";
import { Suspense, type ReactNode } from "react";

import { ThemeToggle } from "@/components/theme-toggle";

import { SetupSteps } from "./_components/setup-steps";

/** The setup wizard (§8.A): steps on the side, one step per page. */
export default function SetupLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="flex items-center justify-between border-b px-6 py-4">
        <span className="font-heading text-lg font-semibold tracking-tight">
          Set up your business
        </span>
        <div className="flex items-center gap-4">
          <Link href="/dashboard" className="text-sm text-muted-foreground hover:text-foreground">
            Finish later
          </Link>
          <ThemeToggle />
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-4 py-8 md:flex-row">
        <aside className="md:w-64 md:shrink-0">
          <Suspense fallback={null}>
            <SetupSteps />
          </Suspense>
        </aside>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
