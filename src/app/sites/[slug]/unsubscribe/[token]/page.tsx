// Message choices (Task 12.8): the page a marketing message's unsubscribe
// link opens, <slug>.<platform>/unsubscribe/<token> or <custom domain>/…
// (the proxy rewrites it here). Opening it changes nothing: the customer
// chooses, or unsubscribes with one button. Mail apps' own unsubscribe
// button posts to /api/public/unsubscribe/<token> instead.
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { isAppError } from "@/lib/errors";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { consentTokenSchema, type ConsentPreferences } from "@/modules/privacy";
import { getConsentPreferences } from "@/modules/privacy/server";
import { findSiteBySlug } from "@/modules/tenants/server";

import { SiteShell, SiteSkeleton } from "../../_components/site-shell";
import { ConsentForm } from "./consent-form";

export const metadata: Metadata = { title: "Your messages", robots: { index: false } };

async function Unsubscribe({ params }: { params: Promise<{ slug: string; token: string }> }) {
  const { slug, token } = await params;
  const site = await findSiteBySlug(slug);
  if (!site) notFound();

  let preferences: ConsentPreferences | null = null;
  if (consentTokenSchema.safeParse(token).success) {
    const ip = requestMetaFromHeaders(await headers()).ip;
    preferences = await getConsentPreferences(site.tenantId, token, { ip }).catch(
      (error: unknown) => {
        if (isAppError(error) && error.code === "NOT_FOUND") return null;
        throw error;
      },
    );
  }

  return (
    <SiteShell site={site} title="Your messages" narrow>
      <Card>
        <CardContent className="flex flex-col gap-4">
          {preferences ? (
            <ConsentForm token={token} initial={preferences} />
          ) : (
            <p role="alert" className="text-sm">
              This link isn&apos;t right, or it has expired. To stop messages from{" "}
              {site.displayName}, ask them directly, or reply STOP to their WhatsApp messages.
            </p>
          )}
        </CardContent>
      </Card>
    </SiteShell>
  );
}

export default function UnsubscribePage({
  params,
}: PageProps<"/sites/[slug]/unsubscribe/[token]">) {
  return (
    <Suspense fallback={<SiteSkeleton />}>
      <Unsubscribe params={params} />
    </Suspense>
  );
}
