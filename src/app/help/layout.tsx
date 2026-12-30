import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { BrandMark } from "@/components/shared/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { publicEnv } from "@/lib/env/public";

export const metadata: Metadata = {
  title: { template: "%s · MakerZone Help", default: "MakerZone Help" },
  description: "Answers and guides for running your business on MakerZone.",
};

/**
 * The help centre (Task 12.3): public, signed in or not. Served at /help on
 * the platform's hosts and at the root of help.<platform> (the proxy).
 */
export default function HelpLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b bg-background/95">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-6 py-3">
          <Link href="/help" aria-label="MakerZone Help home">
            <BrandMark>MakerZone Help</BrandMark>
          </Link>
          <nav aria-label="Help centre" className="ml-auto flex items-center gap-1">
            <Button asChild variant="ghost" size="sm">
              <a href={`${publicEnv.NEXT_PUBLIC_APP_URL}/support`}>Contact support</a>
            </Button>
            <Button asChild variant="ghost" size="sm">
              <a href={`${publicEnv.NEXT_PUBLIC_APP_URL}/dashboard`}>Open MakerZone</a>
            </Button>
            <ThemeToggle />
          </nav>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-6 py-8">
        {children}
      </main>
      <footer className="border-t">
        <p className="mx-auto w-full max-w-5xl px-6 py-4 text-xs text-muted-foreground">
          MakerZone Help · Can&apos;t find what you need?{" "}
          <a href={`${publicEnv.NEXT_PUBLIC_APP_URL}/support/new`} className="underline">
            Ask support
          </a>
          .
        </p>
      </footer>
    </div>
  );
}
