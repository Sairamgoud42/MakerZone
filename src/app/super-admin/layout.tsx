import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

import { signOutFormAction } from "../(auth)/actions";

export const metadata: Metadata = {
  title: { default: "MakerZone Admin", template: "%s · MakerZone Admin" },
  // The portal is not for search engines.
  robots: { index: false, follow: false },
};

const NAV = [
  { href: "/", label: "Dashboard" },
  { href: "/tenants", label: "Businesses" },
  { href: "/payments", label: "Payments" },
  // Super Admins only; the page says so to Support Admins (§15.3).
  { href: "/revenue", label: "Revenue" },
  { href: "/modules", label: "Modules" },
  { href: "/plans", label: "Plans" },
  { href: "/usage", label: "Usage" },
  { href: "/flags", label: "Flags" },
  { href: "/users", label: "Admins" },
  { href: "/templates", label: "Templates" },
  { href: "/settings", label: "Settings" },
  { href: "/audit", label: "Audit log" },
];

/**
 * Super Admin portal (admin.<platform>). The proxy rewrites that host to
 * /super-admin/…; this folder is unreachable from any other host. Each page
 * checks access itself (platform admin + MFA), so the shell holds no data.
 */
export default function SuperAdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="flex items-center justify-between gap-4 border-b px-6 py-3">
        <div className="flex items-center gap-6">
          <Link href="/" className="font-heading text-lg font-semibold tracking-tight">
            MakerZone <span className="text-muted-foreground">Admin</span>
          </Link>
          <nav aria-label="Admin" className="flex gap-4 text-sm">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="text-muted-foreground hover:text-foreground"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-2">
          <form action={signOutFormAction}>
            <Button type="submit" variant="ghost" size="sm">
              Sign out
            </Button>
          </form>
          <ThemeToggle />
        </div>
      </header>
      <main className="flex flex-1 flex-col">{children}</main>
    </div>
  );
}
