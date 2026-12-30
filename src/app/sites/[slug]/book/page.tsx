// The booking portal (FR-APT-13, Task 7.11): customers pick a service, a day
// and a free time on the business's own site, no account needed. Reached as
// <slug>.<platform>/book or <custom domain>/book (the proxy rewrites it here).
// The offer is read on the server; free times and the booking go through
// /api/public/booking, which the proxy ties to this business.
import type { Metadata } from "next";
import { CalendarOff } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { publicEnv } from "@/lib/env/public";
import { isAppError } from "@/lib/errors";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { getPortalBusiness } from "@/modules/appointments/server";
import { findSiteBySlug } from "@/modules/tenants/server";

import { SiteShell, SiteSkeleton } from "../_components/site-shell";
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
    <SiteShell
      site={site}
      title="Book an appointment"
      description={
        <Link
          href="/my-bookings"
          className="self-start text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          Already booked? See or cancel your bookings
        </Link>
      }
    >
      {business === "busy" ? (
        <EmptyState>
          <span role="alert">
            Too many requests from your connection. Please try again in a few minutes.
          </span>
        </EmptyState>
      ) : business ? (
        <BookingPortal business={business} siteKey={publicEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY} />
      ) : (
        <EmptyState icon={CalendarOff}>
          <span data-testid="booking-closed">
            {site.displayName} doesn&apos;t take bookings online at the moment. Please contact them
            directly.
          </span>
        </EmptyState>
      )}
    </SiteShell>
  );
}

export default function BookPage({ params }: PageProps<"/sites/[slug]/book">) {
  return (
    <Suspense fallback={<SiteSkeleton />}>
      <Book params={params} />
    </Suspense>
  );
}
