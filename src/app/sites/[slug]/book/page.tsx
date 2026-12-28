// The booking portal (FR-APT-13, Task 7.11): customers pick a service, a day
// and a free time on the business's own site, no account needed. Reached as
// <slug>.<platform>/book or <custom domain>/book (the proxy rewrites it here).
// The offer is read on the server; free times and the booking go through
// /api/public/booking, which the proxy ties to this business.
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { publicEnv } from "@/lib/env/public";
import { isAppError } from "@/lib/errors";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { brandStyle } from "@/lib/theme/brand";
import { getPortalBusiness } from "@/modules/appointments/server";
import { findSiteBySlug } from "@/modules/tenants/server";

import { BookingPortal } from "./booking-portal";

export const metadata: Metadata = { title: "Book an appointment" };

async function Book({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const site = await findSiteBySlug(slug);
  if (!site) notFound();
  const meta = requestMetaFromHeaders(await headers());
  // Too many reads from this visitor: say so, rather than an error page.
  const business = await getPortalBusiness(site.tenantId, meta).catch((error: unknown) => {
    if (isAppError(error) && error.code === "RATE_LIMITED") return "busy" as const;
    throw error;
  });

  return (
    <main
      style={brandStyle(site.primaryColour)}
      className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6 sm:py-12"
    >
      <header className="flex flex-col gap-1">
        <Link href="/" className="text-sm text-muted-foreground hover:underline">
          {site.displayName}
        </Link>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Book an appointment</h1>
        <Link href="/my-bookings" className="text-sm text-muted-foreground hover:underline">
          Already booked? See or cancel your bookings
        </Link>
      </header>
      {business === "busy" ? (
        <p className="text-muted-foreground" role="alert">
          Too many requests from your connection. Please try again in a few minutes.
        </p>
      ) : business ? (
        <BookingPortal business={business} siteKey={publicEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY} />
      ) : (
        <p className="text-muted-foreground" data-testid="booking-closed">
          {site.displayName} doesn&apos;t take bookings online at the moment. Please contact them
          directly.
        </p>
      )}
    </main>
  );
}

export default function BookPage({ params }: PageProps<"/sites/[slug]/book">) {
  return (
    <Suspense fallback={null}>
      <Book params={params} />
    </Suspense>
  );
}
