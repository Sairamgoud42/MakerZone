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
import { brandStyle } from "@/lib/theme/brand";
import { CUSTOMER_SESSION_COOKIE } from "@/modules/appointments";
import { customerFromSession } from "@/modules/appointments/server";
import { findSiteBySlug } from "@/modules/tenants/server";

import { CustomerSignIn, MyBookings } from "./customer-portal";

export const metadata: Metadata = { title: "My bookings", robots: { index: false } };

async function Portal({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const site = await findSiteBySlug(slug);
  if (!site) notFound();
  const token = (await cookies()).get(CUSTOMER_SESSION_COOKIE)?.value;
  const customer = await customerFromSession(site.tenantId, token).catch(() => null);

  return (
    <main
      style={brandStyle(site.primaryColour)}
      className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6 sm:py-12"
    >
      <header className="flex flex-col gap-1">
        <Link href="/" className="text-sm text-muted-foreground hover:underline">
          {site.displayName}
        </Link>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">My bookings</h1>
      </header>
      {customer ? (
        <MyBookings name={customer.name} />
      ) : (
        <CustomerSignIn siteKey={publicEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY} />
      )}
      <Link href="/book" className="text-sm text-muted-foreground hover:underline">
        Book an appointment
      </Link>
    </main>
  );
}

export default function MyBookingsPage({ params }: PageProps<"/sites/[slug]/my-bookings">) {
  return (
    <Suspense fallback={null}>
      <Portal params={params} />
    </Suspense>
  );
}
