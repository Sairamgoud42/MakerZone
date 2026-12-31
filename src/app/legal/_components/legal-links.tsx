import Link from "next/link";

import { cn } from "@/lib/utils";
import { LEGAL_DOCUMENTS } from "@/modules/privacy";

/** "Terms · Privacy": the footer of the platform's public pages (Task 12.8). */
export function LegalLinks({ className }: { className?: string }) {
  return (
    <nav
      aria-label="Legal"
      className={cn("flex justify-center gap-3 text-xs text-muted-foreground", className)}
    >
      <Link href={LEGAL_DOCUMENTS.terms.href} className="hover:underline">
        Terms of Service
      </Link>
      <span aria-hidden>·</span>
      <Link href={LEGAL_DOCUMENTS.privacy.href} className="hover:underline">
        Privacy Policy
      </Link>
    </nav>
  );
}
