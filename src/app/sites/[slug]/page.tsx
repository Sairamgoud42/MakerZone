// A business's public site (Task 3.7 placeholder). Reached only through the
// business's own host: the proxy rewrites <slug>.<platform>/… and verified
// custom domains to /sites/<slug>/…, and answers 404 for /sites on other hosts.
// The booking portal and store replace this in later phases.
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { brandStyle } from "@/lib/theme/brand";
import { findSiteBySlug } from "@/modules/tenants/server";

async function Site({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const site = await findSiteBySlug(slug);
  if (!site) notFound();

  return (
    <main
      style={brandStyle(site.primaryColour)}
      className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-4 px-6 py-16 text-center"
    >
      <h1 className="font-heading text-3xl font-semibold tracking-tight" data-testid="site-name">
        {site.displayName}
      </h1>
      <p className="text-muted-foreground">Online booking and our store are coming soon.</p>
      <div className="h-1 w-16 rounded-full bg-primary" aria-hidden />
    </main>
  );
}

export default function SitePage({ params }: PageProps<"/sites/[slug]">) {
  return (
    <Suspense fallback={null}>
      <Site params={params} />
    </Suspense>
  );
}
