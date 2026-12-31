"use client";

import { FileText } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { LEGAL_DOCUMENTS, type LegalStatus } from "@/modules/privacy";

import { acceptLegalDocumentsAction } from "./legal-actions";

/** Asks to accept the current Terms of Service and Privacy Policy, with links to both. */
export function LegalBannerView({ status }: { status: LegalStatus }) {
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  if (hidden) return null;

  const updated = status.documents.some((d) => d.acceptedVersion !== null);
  const version = (kind: "terms" | "privacy") =>
    status.documents.find((d) => d.kind === kind)?.version ?? LEGAL_DOCUMENTS[kind].version;

  function accept() {
    startTransition(async () => {
      const result = await acceptLegalDocumentsAction({
        terms: version("terms"),
        privacy: version("privacy"),
      });
      if (result.ok) setHidden(true);
      else setError(result.error.message);
    });
  }

  return (
    <div
      role="status"
      data-testid="legal-banner"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-muted/60 px-4 py-2 text-sm sm:px-8"
    >
      <FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span>
        {updated ? "We've updated our " : "Please review MakerZone's "}
        <Link
          href={LEGAL_DOCUMENTS.terms.href}
          target="_blank"
          className="font-medium underline underline-offset-4"
        >
          Terms of Service
        </Link>{" "}
        and{" "}
        <Link
          href={LEGAL_DOCUMENTS.privacy.href}
          target="_blank"
          className="font-medium underline underline-offset-4"
        >
          Privacy Policy
        </Link>
        {updated ? ". Please read and accept them to keep using MakerZone." : ", and accept them."}
      </span>
      <Button size="sm" onClick={accept} disabled={pending}>
        {pending ? "Saving…" : "Accept"}
      </Button>
      {error && (
        <p role="alert" className="basis-full text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
