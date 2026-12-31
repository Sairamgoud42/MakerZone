import Link from "next/link";
import type { ReactNode } from "react";

import { BrandMark } from "@/components/shared/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { LEGAL_DOCUMENTS } from "@/modules/privacy";

/**
 * MakerZone's Terms of Service and Privacy Policy (Task 12.8): public, signed
 * in or not, on the platform's hosts.
 */
export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b bg-background/95">
        <div className="mx-auto flex w-full max-w-3xl items-center gap-3 px-6 py-3">
          <Link href="/" aria-label="MakerZone home">
            <BrandMark>MakerZone</BrandMark>
          </Link>
          <nav aria-label="Legal" className="ml-auto flex items-center gap-4 text-sm">
            <Link href={LEGAL_DOCUMENTS.terms.href} className="hover:underline">
              Terms
            </Link>
            <Link href={LEGAL_DOCUMENTS.privacy.href} className="hover:underline">
              Privacy
            </Link>
            <ThemeToggle />
          </nav>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 py-10">
        {children}
      </main>
    </div>
  );
}
