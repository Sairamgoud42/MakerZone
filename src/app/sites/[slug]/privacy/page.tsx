// A business's privacy notice for its customers (Task 12.8, DPDP Act 2023 §5):
// <slug>.<platform>/privacy or <custom domain>/privacy (the proxy rewrites it
// here). Written from what the business actually uses: offers only when it
// sends them, feedback only when it asks for it. The business is the data
// fiduciary; MakerZone processes the data for it.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { publicEnv } from "@/lib/env/public";
import { LEGAL_DOCUMENTS } from "@/modules/privacy";
import { getSitePrivacyNotice } from "@/modules/privacy/server";
import { findSiteBySlug } from "@/modules/tenants/server";

import { SiteShell, SiteSkeleton } from "../_components/site-shell";

export const metadata: Metadata = { title: "Privacy notice" };

async function Notice({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const site = await findSiteBySlug(slug);
  if (!site) notFound();
  const notice = await getSitePrivacyNotice(site.tenantId);
  if (!notice) notFound();

  const name = notice.displayName;
  const contact = [notice.email, notice.phone].filter(Boolean).join(" or ");

  return (
    <SiteShell
      site={site}
      title="Privacy notice"
      description={
        <p className="text-sm text-muted-foreground">
          How {name} uses your personal data, and your choices.
        </p>
      }
    >
      <Card>
        <CardContent className="flex flex-col gap-5 text-sm leading-relaxed [&_h2]:font-heading [&_h2]:text-base [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc">
          <section className="flex flex-col gap-2">
            <h2>Who we are</h2>
            <p>
              {notice.legalName}
              {notice.legalName !== name ? ` (${name})` : ""}
              {notice.address ? `, ${notice.address}` : ""}. We decide how your data is used.
            </p>
          </section>

          <section className="flex flex-col gap-2">
            <h2>What we keep</h2>
            <ul>
              <li>Your name, phone number and email address.</li>
              <li>Your birthday or anniversary, if you tell us.</li>
              <li>
                Your bookings and visits, the services you had, and notes that help us serve you.
              </li>
              <li>
                Your invoices and payments. Card and bank details stay with our payment provider.
              </li>
              {notice.asksFeedback && <li>Your ratings and comments about your visits.</li>}
            </ul>
          </section>

          <section className="flex flex-col gap-2">
            <h2>Why we use it</h2>
            <ul>
              <li>To book, confirm and remind you of your appointments.</li>
              <li>To serve you, and to keep the invoices tax law requires.</li>
              {notice.asksFeedback && <li>To ask how your visit went.</li>}
              {notice.sendsOffers && (
                <li>
                  If you agree, to send you offers, birthday or anniversary greetings and reminders
                  to visit again. You can stop these at any time with the link in any of them.
                  Replying STOP to our WhatsApp messages stops all of them.
                </li>
              )}
            </ul>
            <p>We don&apos;t sell your data.</p>
          </section>

          <section className="flex flex-col gap-2">
            <h2>Who else sees it</h2>
            <p>
              We run our bookings, invoices and messages on MakerZone, which keeps your data
              securely for us and uses it only to provide its service to us (its{" "}
              <a
                href={`${publicEnv.NEXT_PUBLIC_APP_URL}${LEGAL_DOCUMENTS.privacy.href}`}
                className="underline underline-offset-4"
              >
                privacy policy
              </a>{" "}
              names the providers it uses to send messages and take payments). We share it with no
              one else, except when the law requires it.
            </p>
          </section>

          <section className="flex flex-col gap-2">
            <h2>How long we keep it</h2>
            <p>
              As long as you are our customer. Invoices and payments are kept for 8 years, as tax
              law requires.
            </p>
          </section>

          <section className="flex flex-col gap-2">
            <h2>Your rights</h2>
            <p>
              You can ask us what data we have about you, to correct it or to delete it, and you can
              withdraw any consent you gave
              {contact ? `: write to ${contact}` : ": ask us when you visit"}. If you are not
              satisfied with our answer, you can complain to the Data Protection Board of India.
            </p>
          </section>
        </CardContent>
      </Card>
    </SiteShell>
  );
}

export default function SitePrivacyPage({ params }: PageProps<"/sites/[slug]/privacy">) {
  return (
    <Suspense fallback={<SiteSkeleton />}>
      <Notice params={params} />
    </Suspense>
  );
}
