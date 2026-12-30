// The customer portal (FR-APT-14, Task 10.8): a customer signs in with the
// phone number they booked with (a code by SMS, WhatsApp or email) and sees
// their bookings, cancelling one online until the booking rules' cut-off.
// Reached as <slug>.<platform>/my-bookings or <custom domain>/my-bookings
// (the proxy rewrites it here); the session cookie is that host's only.
import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { publicEnv } from "@/lib/env/public";
import { CUSTOMER_SESSION_COOKIE } from "@/modules/appointments";
import { customerFromSession } from "@/modules/appointments/server";
import { findSiteBySlug } from "@/modules/tenants/server";

import { SiteShell, SiteSkeleton } from "../_components/site-shell";
import { CustomerSignIn, MyBookings } from "./customer-portal";

export const metadata: Metadata = { title: "My bookings", robots: { index: false } };

async function Portal({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const site = await findSiteBySlug(slug);
  if (!site) notFound();
  const token = (await cookies()).get(CUSTOMER_SESSION_COOKIE)?.value;
  const customer = await customerFromSession(site.tenantId, token).catch(() => null);

  return (
    <SiteShell site={site} title="My bookings">
      {customer ? (
        <MyBookings name={customer.name} />
      ) : (
        <CustomerSignIn siteKey={publicEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY} />
      )}
      <Link
        href="/book"
        className="self-start text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        Book an appointment
      </Link>
    </SiteShell>
  );
}

export default function MyBookingsPage({ params }: PageProps<"/sites/[slug]/my-bookings">) {
  return (
    <Suspense fallback={<SiteSkeleton />}>
      <Portal params={params} />
    </Suspense>
  );
}
