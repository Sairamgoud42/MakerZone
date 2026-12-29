// Feedback after a visit (FR-CRM-09, Task 11.7): the page a customer's link
// opens, <slug>.<platform>/feedback/<token> or <custom domain>/feedback/<token>
// (the proxy rewrites it here). A rating from 1 to 5 and a comment, which can
// be changed until the link expires.
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { isAppError } from "@/lib/errors";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { brandStyle } from "@/lib/theme/brand";
import { feedbackTokenSchema, type FeedbackRequest } from "@/modules/crm";
import { getFeedbackRequest } from "@/modules/crm/server";
import { findSiteBySlug } from "@/modules/tenants/server";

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
    <main
      style={brandStyle(site.primaryColour)}
      className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6 sm:py-12"
    >
      <header className="flex flex-col gap-1">
        <Link href="/" className="text-sm text-muted-foreground hover:underline">
          {site.displayName}
        </Link>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">How was your visit?</h1>
      </header>
      {request ? (
        <>
          <p className="text-sm">
            {request.services ?? "Your visit"} at {request.branchName}, {request.date}.
          </p>
          <FeedbackForm token={token} initial={request} />
        </>
      ) : (
        <p role="alert" className="text-sm">
          This feedback link isn&apos;t right, or the visit is no longer on record. If you copied
          it, check that nothing is missing.
        </p>
      )}
    </main>
  );
}

export default function FeedbackPage({ params }: PageProps<"/sites/[slug]/feedback/[token]">) {
  return (
    <Suspense fallback={null}>
      <Feedback params={params} />
    </Suspense>
  );
}
