import type { Metadata } from "next";
import Link from "next/link";

import { LEGAL_DOCUMENTS } from "@/modules/privacy";

import { LegalPage } from "../_components/legal-page";

export const metadata: Metadata = {
  title: "Terms of Service · MakerZone",
  description: "The terms for using MakerZone.",
};

/**
 * MakerZone's Terms of Service (Task 12.8, §26.2), with the terms on which it
 * processes businesses' customer data. A new version: change this text and
 * its version in src/modules/privacy/legal.ts, and add it to
 * platform.legal_documents in a migration.
 */
export default function TermsPage() {
  return (
    <LegalPage kind="terms">
      <section className="flex flex-col gap-2">
        <h2>1. These terms</h2>
        <p>
          These terms are between you and MakerZone, and apply when you create an account or use
          MakerZone. If you use it for a business, you confirm you may accept them for that
          business. You must be 18 or over.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2>2. Your account</h2>
        <p>
          Keep your password safe, and turn on an authenticator app for extra protection. A
          business&apos;s owners decide who is on its team and what each person may do, and are
          responsible for what their team does in MakerZone.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2>3. Your business&apos;s data</h2>
        <p>
          The data your business keeps in MakerZone is yours. For your customers&apos; personal
          data, your business is the data fiduciary and MakerZone is your data processor. You are
          responsible for:
        </p>
        <ul>
          <li>
            having a lawful reason to keep your customers&apos; data, and telling them about it
            (each business site has a privacy notice you can point them to);
          </li>
          <li>
            sending offers and greetings only to customers who agreed to them. MakerZone records
            each customer&apos;s consent, adds an unsubscribe link to marketing emails and stops
            them when the customer says no;
          </li>
          <li>what you write in your messages, invoices and site.</li>
        </ul>
        <p>On our side, for that data, we:</p>
        <ul>
          <li>use it only to provide MakerZone to you, as you instruct through the app;</li>
          <li>keep it confidential and secure, and apart from every other business&apos;s;</li>
          <li>
            use only the service providers named in our{" "}
            <Link href={LEGAL_DOCUMENTS.privacy.href} className="underline underline-offset-4">
              Privacy Policy
            </Link>
            , under contracts that protect it;
          </li>
          <li>
            help you answer your customers&apos; requests, for example with the export of all your
            data;
          </li>
          <li>tell you without undue delay if a breach affects it;</li>
          <li>delete it when you delete your business, as described below.</li>
        </ul>
      </section>

      <section className="flex flex-col gap-2">
        <h2>4. Fair use</h2>
        <p>Don&apos;t use MakerZone to:</p>
        <ul>
          <li>
            send spam, or messages that break TRAI&apos;s rules for SMS or WhatsApp&apos;s business
            policies;
          </li>
          <li>store or send anything unlawful, or anyone else&apos;s data without the right to;</li>
          <li>
            try to get around its security, reach other businesses&apos; data, or overload it;
          </li>
          <li>resell it without our written agreement.</li>
        </ul>
      </section>

      <section className="flex flex-col gap-2">
        <h2>5. Plans and payment</h2>
        <ul>
          <li>
            Prices are shown before you choose a plan and exclude GST, which is added to the
            invoice.
          </li>
          <li>
            A paid plan renews each period until you cancel; cancelling stops the next renewal and
            the plan stays until the end of the period you paid for.
          </li>
          <li>SMS and WhatsApp messages use your plan&apos;s allowance, then messaging credits.</li>
          <li>
            If a payment fails, the business has a grace period, then becomes read-only and finally
            suspended until it is paid. Its data is kept meanwhile.
          </li>
          <li>
            Payments your customers make to your business (for example booking deposits) go to your
            own Razorpay account, under your agreement with Razorpay and your refund policy.
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-2">
        <h2>6. Exporting and deleting</h2>
        <p>
          A business&apos;s owners can export all of its data at any time, and can delete the
          business in Settings → Your data. It is deleted 30 days later, and can be kept until then.
          Invoices and payments are kept for 8 years, as tax law requires, without your
          customers&apos; details, and then deleted.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2>7. The service</h2>
        <p>
          We work to keep MakerZone available and secure, and tell you in the app about planned
          maintenance. We may improve and change it; we won&apos;t remove something important you
          pay for without telling you first.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2>8. Suspension and ending</h2>
        <p>
          You can stop using MakerZone at any time. We may suspend a business that breaks these
          terms or doesn&apos;t pay, after telling it why where we can.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2>9. Liability</h2>
        <p>
          To the extent the law allows, MakerZone isn&apos;t liable for indirect losses (such as
          lost profits), and its total liability is limited to what your business paid us in the 12
          months before the claim. Nothing in these terms limits liability that the law doesn&apos;t
          allow to be limited.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2>10. Changes and law</h2>
        <p>
          Each version of these terms is dated. When we make a change that matters, we ask you to
          accept the new version the next time you open MakerZone. These terms are governed by the
          laws of India, and disputes go to the courts of India.
        </p>
      </section>
    </LegalPage>
  );
}
