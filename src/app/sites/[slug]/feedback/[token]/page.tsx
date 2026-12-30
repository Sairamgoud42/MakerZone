// Feedback after a visit (FR-CRM-09, Task 11.7): the page a customer's link
// opens, <slug>.<platform>/feedback/<token> or <custom domain>/feedback/<token>
// (the proxy rewrites it here). A rating from 1 to 5 and a comment, which can
// be changed until the link expires.
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { isAppError } from "@/lib/errors";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { feedbackTokenSchema, type FeedbackRequest } from "@/modules/crm";
import { getFeedbackRequest } from "@/modules/crm/server";
import { findSiteBySlug } from "@/modules/tenants/server";

import { SiteShell, SiteSkeleton } from "../../_components/site-shell";
import { FeedbackForm } from "./feedback-form";

export const metadata: Metadata = { title: "Your feedback", robots: { index: false } };

async function Feedback({ params }: { params: Promise<{ slug: string; token: string }> }) {
  const { slug, token } = await params;
  const site = await findSiteBySlug(slug);
  if (!site) notFound();

  let request: FeedbackRequest | null = null;
  if (feedbackTokenSchema.safeParse(token).success) {
    const ip = requestMetaFromHeaders(await headers()).ip;
    request = await getFeedbackRequest(site.tenantId, token, { ip }).catch((error: unknown) => {
      if (isAppError(error) && error.code === "NOT_FOUND") return null;
      throw error;
    });
  }

  return (
    <SiteShell site={site} title="How was your visit?" narrow>
      <Card>
        <CardContent className="flex flex-col gap-4">
          {request ? (
            <>
              <p className="font-medium">
                {request.services ?? "Your visit"} at {request.branchName}, {request.date}.
              </p>
              <FeedbackForm token={token} initial={request} />
            </>
          ) : (
            <p role="alert" className="text-sm">
              This feedback link isn&apos;t right, or the visit is no longer on record. If you
              copied it, check that nothing is missing.
            </p>
          )}
        </CardContent>
      </Card>
    </SiteShell>
  );
}

export default function FeedbackPage({ params }: PageProps<"/sites/[slug]/feedback/[token]">) {
  return (
    <Suspense fallback={<SiteSkeleton />}>
      <Feedback params={params} />
    </Suspense>
  );
}
