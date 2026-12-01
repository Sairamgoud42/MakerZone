import type { Metadata } from "next";
import type { ReactNode } from "react";

import { ThemeToggle } from "@/components/theme-toggle";

export const metadata: Metadata = {
  title: { default: "MakerZone Admin", template: "%s · MakerZone Admin" },
  // The portal is not for search engines.
  robots: { index: false, follow: false },
};

/**
 * Super Admin portal (admin.<platform>). The proxy rewrites that host to
 * /super-admin/…; this folder is unreachable from any other host. Each page
 * checks access itself (platform admin + MFA).
 */
export default function SuperAdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="flex items-center justify-between border-b px-6 py-3">
        <span className="font-heading text-lg font-semibold tracking-tight">
          MakerZone <span className="text-muted-foreground">Admin</span>
        </span>
        <ThemeToggle />
      </header>
      <main className="flex flex-1 flex-col">{children}</main>
    </div>
  );
}
