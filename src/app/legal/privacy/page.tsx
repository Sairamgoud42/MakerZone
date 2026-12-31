import type { Metadata } from "next";
import Link from "next/link";

import { LEGAL_DOCUMENTS } from "@/modules/privacy";

import { LegalPage } from "../_components/legal-page";

export const metadata: Metadata = {
  title: "Privacy Policy · MakerZone",
  description: "How MakerZone collects, uses and protects personal data.",
};

/**
 * MakerZone's Privacy Policy (Task 12.8, §26.2: DPDP Act 2023). A new
 * version: change this text and its version in src/modules/privacy/legal.ts,
 * and add it to platform.legal_documents in a migration.
 */
export default function PrivacyPolicyPage() {
  return (
    <LegalPage kind="privacy">
      <section className="flex flex-col gap-2">
        <h2>Who we are, and whose data this covers</h2>
        <p>
          MakerZone is software that salons, clinics and other service businesses use to run their
          bookings, customers, billing and messages. Personal data reaches us in two ways, and our
          role is different for each:
        </p>
        <ul>
          <li>
            <strong>Your MakerZone account.</strong> When you sign up, or a business adds you to its
            team, we decide how your account data is used. For this data we are the data fiduciary
            under India&apos;s Digital Personal Data Protection Act, 2023, and this policy applies.
          </li>
          <li>
            <strong>A business&apos;s customers.</strong> The bookings, visits, invoices and
            messages a business keeps about its own customers belong to that business. The business
            decides how they are used, and we process them only on its behalf, to run the service.
            If you are a customer of a business, its own privacy notice applies (there is one on
            each business&apos;s booking site), and the business is the one to contact about your
            data.
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-2">
        <h2>What we collect</h2>
        <ul>
          <li>
            Account: your name, email address, phone number, password (stored only as a secure hash)
            and, if you set one up, your authenticator.
          </li>
          <li>
            Business details: legal and display names, GSTIN and PAN, addresses, contact details,
            branding, and the settings you choose.
          </li>
          <li>
            Activity: sign-ins and sign-in failures with the IP address and browser, and an audit
            log of changes, to keep accounts and data safe.
          </li>
          <li>
            Billing: your plan, invoices and payments. Card and bank details are entered with our
            payment provider, Razorpay, and never reach us.
          </li>
          <li>Support: what you write to us and the files you attach.</li>
        </ul>
      </section>

      <section className="flex flex-col gap-2">
        <h2>Why we use it</h2>
        <ul>
          <li>
            To provide MakerZone: your account, your business&apos;s workspace, and the emails and
            messages it sends.
          </li>
          <li>
            To keep it secure: sign-in protection, finding and stopping abuse, and investigating
            problems.
          </li>
          <li>To bill you and meet our tax and accounting duties.</li>
          <li>To help you when you ask for support.</li>
          <li>
            To tell you about your account, billing, security and changes to the service. We send
            marketing only if you agree to it.
          </li>
        </ul>
        <p>We don&apos;t sell personal data, and we don&apos;t use it for advertising profiles.</p>
      </section>

      <section className="flex flex-col gap-2">
        <h2>Who we share it with</h2>
        <p>
          Only the service providers that help us run MakerZone, and only what each needs, under
          contracts that oblige them to protect it: hosting and our database (Vercel, Supabase),
          email (Resend), SMS (MSG91), WhatsApp (Meta), payments (Razorpay), error monitoring
          (Sentry) and bot protection (Cloudflare Turnstile). Our application runs in Mumbai, India;
          some providers may process data in other countries, with safeguards. We also share data
          when the law requires it.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2>How long we keep it</h2>
        <ul>
          <li>Your account data, for as long as you have an account.</li>
          <li>
            A business&apos;s data, until its owner deletes the business (Settings → Your data).
            Everything is then deleted 30 days later, except invoices and payments, which tax law
            requires us to keep for 8 years. Those are kept without the customers&apos; details, and
            then deleted too.
          </li>
          <li>Backups, for a limited time, after which they are overwritten.</li>
        </ul>
      </section>

      <section className="flex flex-col gap-2">
        <h2>Your rights</h2>
        <p>You can ask us to:</p>
        <ul>
          <li>tell you what personal data we have about you and how we use it;</li>
          <li>correct, complete or update it (most of it you can change yourself in the app);</li>
          <li>erase it, unless the law requires us to keep it;</li>
          <li>withdraw a consent you gave, as easily as you gave it;</li>
          <li>let someone you nominate act for you if you die or can&apos;t act yourself.</li>
        </ul>
        <p>
          A business&apos;s owners can also export all of its data, or delete the business, in
          Settings → Your data. If you are not satisfied with how we handle a complaint, you can
          take it to the Data Protection Board of India.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2>How we protect it</h2>
        <p>
          Data is encrypted in transit and at rest. Each business&apos;s data is kept apart from
          every other&apos;s by the database itself, team members see only what their role allows,
          and you can protect your account with an authenticator app. Important changes are recorded
          in an audit log. If a breach affects your data, we will tell you and the authorities as
          the law requires.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2>Children</h2>
        <p>MakerZone accounts are for adults (18 and over) using it for a business.</p>
      </section>

      <section className="flex flex-col gap-2">
        <h2>Changes to this policy</h2>
        <p>
          Each version is dated. When we make a change that matters, we ask you to accept the new
          version the next time you open MakerZone. See also our{" "}
          <Link href={LEGAL_DOCUMENTS.terms.href} className="underline underline-offset-4">
            Terms of Service
          </Link>
          .
        </p>
      </section>
    </LegalPage>
  );
}
