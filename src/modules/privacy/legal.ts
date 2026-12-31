/**
 * MakerZone's Terms of Service and Privacy Policy (Task 12.8): their current
 * versions, which people accept at sign-up and again after a change.
 * Client-safe.
 *
 * A new version: change the page's text, set its version here (the date it
 * takes effect, YYYY-MM-DD) and add the row to platform.legal_documents in
 * a migration. Everyone is then asked to accept it in the workspace.
 */
import { z } from "zod";

export const LEGAL_KINDS = ["privacy", "terms"] as const;
export type LegalKind = (typeof LEGAL_KINDS)[number];

export const LEGAL_DOCUMENTS = {
  terms: { title: "Terms of Service", version: "2026-12-31", href: "/legal/terms" },
  privacy: { title: "Privacy Policy", version: "2026-12-31", href: "/legal/privacy" },
} as const satisfies Record<LegalKind, { title: string; version: string; href: string }>;

/** What the sign-up checkbox and the workspace prompt accept. */
export const LEGAL_VERSIONS: Record<LegalKind, string> = {
  terms: LEGAL_DOCUMENTS.terms.version,
  privacy: LEGAL_DOCUMENTS.privacy.version,
};

/** "31 December 2026". */
export function legalDate(version: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${version}T00:00:00Z`));
}

export interface LegalDocumentStatus {
  kind: LegalKind;
  title: string;
  version: string;
  acceptedVersion: string | null;
  acceptedAt: string | null;
}

export interface LegalStatus {
  documents: LegalDocumentStatus[];
  needsAcceptance: boolean;
}

export const acceptLegalSchema = z
  .object({
    terms: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/),
    privacy: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/),
  })
  .strict();
export type AcceptLegalInput = z.infer<typeof acceptLegalSchema>;

/** Who runs MakerZone and whom to write to (Super Admin → Settings). */
export interface PlatformLegalDetails {
  company: string | null;
  address: string | null;
  grievanceOfficer: string | null;
  grievanceEmail: string | null;
  supportEmail: string | null;
  supportPhone: string | null;
}
