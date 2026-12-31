// A business's public site (Task 3.7 placeholder). Reached only through the
// business's own host: the proxy rewrites <slug>.<platform>/… and verified
// custom domains to /sites/<slug>/…, and answers 404 for /sites on other hosts.
// It links to the booking portal (/book) and the customer portal
// (/my-bookings, Task 10.8) when the business takes bookings online; the
// store comes in a later phase.
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { BusinessMark } from "@/components/shared/business-mark";
import { Button } from "@/components/ui/button";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { brandStyle } from "@/lib/theme/brand";
import { getPortalBusiness } from "@/modules/appointments/server";
import { findSiteBySlug } from "@/modules/tenants/server";

import { SiteSkeleton } from "./_components/site-shell";

async function Site({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const site = await findSiteBySlug(slug);
  if (!site) notFound();
  // Whether it takes bookings online. If the check fails (e.g. too many reads
  // from this visitor), the link stays: /book explains.
  const takesBookings = await getPortalBusiness(
    site.tenantId,
    requestMetaFromHeaders(await headers()),
  ).then(
    (business) => business !== null,
    () => true,
  );

  return (
    <main
      style={brandStyle(site.primaryColour)}
      className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-4 px-6 py-16 text-center"
    >
      <BusinessMark business={site} large />
      <h1 className="font-heading text-3xl font-semibold tracking-tight" data-testid="site-name">
        {site.displayName}
      </h1>
      {takesBookings ? (
        <div className="mt-2 flex flex-wrap justify-center gap-3">
          <Button size="lg" asChild>
            <Link href="/book">Book an appointment</Link>
          </Button>
          <Button size="lg" variant="outline" asChild>
            <Link href="/my-bookings">My bookings</Link>
          </Button>
        </div>
      ) : (
        <p className="text-muted-foreground">Online booking and our store are coming soon.</p>
      )}
    </main>
  );
}

export default function SitePage({ params }: PageProps<"/sites/[slug]">) {
  return (
    <Suspense fallback={<SiteSkeleton />}>
      <Site params={params} />
    </Suspense>
  );
}
