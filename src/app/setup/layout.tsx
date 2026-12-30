import Link from "next/link";
import { Suspense, type ReactNode } from "react";

import { FocusShell } from "@/components/layouts/focus-shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { SetupSteps } from "./_components/setup-steps";

/** The setup wizard (§8.A): steps on the side, one step per page. */
export default function SetupLayout({ children }: { children: ReactNode }) {
  return (
    <FocusShell
      end={
        <Button asChild variant="ghost" size="sm">
          <Link href="/dashboard">Finish later</Link>
        </Button>
      }
    >
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6 md:flex-row md:gap-8 md:py-8">
        <aside className="flex flex-col gap-3 md:w-64 md:shrink-0">
          <p className="font-heading font-semibold tracking-tight">Set up your business</p>
          <Suspense fallback={<Skeleton className="h-8 w-full md:h-80" />}>
            <SetupSteps />
          </Suspense>
        </aside>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </FocusShell>
  );
}
