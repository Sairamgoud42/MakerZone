import type { Metadata } from "next";
import type { ReactNode } from "react";

import { AppShell } from "@/components/layouts/app-shell";
import { MobileNav } from "@/components/layouts/mobile-nav";
import { SidebarNav } from "@/components/layouts/sidebar-nav";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

import { signOutFormAction } from "../(auth)/actions";

export const metadata: Metadata = {
  title: { default: "MakerZone Admin", template: "%s · MakerZone Admin" },
  // The portal is not for search engines.
  robots: { index: false, follow: false },
};

/** The proxy serves this host's /tenants from /super-admin/tenants. */
const BASE = "/super-admin";

const NAV = [
  { href: "/", label: "Dashboard" },
  { href: "/tenants", label: "Businesses" },
  { href: "/domains", label: "Domains" },
  { href: "/support", label: "Support" },
  { href: "/help", label: "Help centre" },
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
  const nav = {
    label: "Admin",
    groups: [{ key: "admin", title: null, links: NAV }],
    basePath: BASE,
  };
  return (
    <AppShell
      home="/"
      brand={
        <>
          MakerZone <span className="text-muted-foreground">Admin</span>
        </>
      }
      mobileNav={<MobileNav {...nav} />}
      end={
        <>
          <form action={signOutFormAction}>
            <Button type="submit" variant="ghost" size="sm">
              Sign out
            </Button>
          </form>
          <ThemeToggle />
        </>
      }
      sidebar={<SidebarNav {...nav} collapsible />}
    >
      {children}
    </AppShell>
  );
}
