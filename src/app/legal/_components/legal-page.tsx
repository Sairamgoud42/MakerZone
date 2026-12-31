import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { logger } from "@/lib/logger";
import { LEGAL_DOCUMENTS, legalDate, type LegalKind } from "@/modules/privacy";
import { getPlatformLegalDetails } from "@/modules/privacy/server";

/** A legal document: its title, version and sections, and whom to write to. */
export function LegalPage({ kind, children }: { kind: LegalKind; children: ReactNode }) {
  const doc = LEGAL_DOCUMENTS[kind];
  return (
    <article className="flex flex-col gap-6 text-sm leading-relaxed [&_h2]:mt-4 [&_h2]:font-heading [&_h2]:text-lg [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_ul]:flex [&_ul]:flex-col [&_ul]:gap-1">
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-3xl font-semibold tracking-tight">{doc.title}</h1>
        <p className="text-muted-foreground">
          Version {doc.version}, in effect from {legalDate(doc.version)}.
        </p>
        <p
          role="note"
          className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-warning"
        >
          This is a working draft. It will be reviewed by a lawyer before MakerZone&apos;s
          commercial launch, and you will be asked to accept the reviewed version.
        </p>
      </header>
      {children}
      <section aria-labelledby="contact" className="flex flex-col gap-2">
        <h2 id="contact">Contact us</h2>
        <Suspense fallback={<Skeleton className="h-16 w-full max-w-md" />}>
          <ContactDetails />
        </Suspense>
      </section>
    </article>
  );
}

/** From Super Admin → Settings, at request time; the page still renders without them. */
async function ContactDetails() {
  await connection();
  const details = await getPlatformLegalDetails().catch((err: unknown) => {
    logger.warn("platform legal details unavailable", { err });
    return null;
  });
  const email = details?.grievanceEmail ?? details?.supportEmail ?? null;
  return (
    <div className="flex flex-col gap-1" data-testid="legal-contact">
      {details?.company && (
        <p>
          MakerZone is run by {details.company}
          {details.address ? `, ${details.address}` : ""}.
        </p>
      )}
      <p>
        For questions about your data or these terms, or a complaint (grievance), write to{" "}
        {details?.grievanceOfficer ? `${details.grievanceOfficer}, ` : "our grievance officer, "}
        {email ? (
          <a href={`mailto:${email}`} className="font-medium underline underline-offset-4">
            {email}
          </a>
        ) : (
          "through Support in the app"
        )}
        . We reply within the time the law sets.
      </p>
      {details?.supportPhone && <p>Phone: {details.supportPhone}</p>}
    </div>
  );
}
