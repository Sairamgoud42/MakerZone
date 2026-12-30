import type { ReactNode } from "react";

import { FocusShell } from "@/components/layouts/focus-shell";

/** Centred layout for sign-in, sign-up and password pages. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <FocusShell home="/">
      <main className="flex flex-1 items-start justify-center px-4 py-8 sm:items-center sm:py-16">
        <div className="w-full max-w-sm">{children}</div>
      </main>
    </FocusShell>
  );
}
