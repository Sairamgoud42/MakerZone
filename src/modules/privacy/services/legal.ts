/**
 * MakerZone's Terms and Privacy Policy (Task 12.8): what the signed-in user
 * accepted, accepting the current versions, and the platform's details for
 * the legal pages.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase, type DatabaseError } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import {
  LEGAL_KINDS,
  type AcceptLegalInput,
  type LegalStatus,
  type PlatformLegalDetails,
} from "../legal";

type Client = SupabaseClient<Database>;

export function legalError(error: DatabaseError): AppError {
  return toAppErrorFromDatabase(error, {
    codes: {
      // The page showed older versions.
      MZ042: (e) => new AppError("CONFLICT", { message: e.message, cause: e }),
    },
  });
}

function unexpected(fn: string, cause: unknown): AppError {
  return new AppError("INTERNAL", { message: `${fn} returned an unexpected shape`, cause });
}

const statusSchema = z
  .object({
    documents: z.array(
      z.object({
        kind: z.enum(LEGAL_KINDS),
        title: z.string(),
        version: z.string(),
        accepted_version: z.string().nullable(),
        accepted_at: z.string().nullable(),
      }),
    ),
    needs_acceptance: z.boolean(),
  })
  .transform((s): LegalStatus => ({
    documents: s.documents.map((d) => ({
      kind: d.kind,
      title: d.title,
      version: d.version,
      acceptedVersion: d.accepted_version,
      acceptedAt: d.accepted_at,
    })),
    needsAcceptance: s.needs_acceptance,
  }));

/** The current documents and what the signed-in user accepted of them. */
export async function getLegalStatus(client: Client): Promise<LegalStatus> {
  const { data, error } = await client.rpc("legal_status");
  if (error) throw legalError(error);
  const parsed = statusSchema.safeParse(data);
  if (!parsed.success) throw unexpected("legal_status", parsed.error);
  return parsed.data;
}

/** Accepts the versions the user was shown; CONFLICT when they aren't current. */
export async function acceptLegalDocuments(
  client: Client,
  versions: AcceptLegalInput,
): Promise<LegalStatus> {
  const { data, error } = await client.rpc("accept_legal_documents", { p_versions: versions });
  if (error) throw legalError(error);
  const parsed = statusSchema.safeParse(data);
  if (!parsed.success) throw unexpected("accept_legal_documents", parsed.error);
  return parsed.data;
}

const detailsSchema = z
  .object({
    company: z.string().nullish(),
    address: z.string().nullish(),
    grievance_officer: z.string().nullish(),
    grievance_email: z.string().nullish(),
    support_email: z.string().nullish(),
    support_phone: z.string().nullish(),
  })
  .transform((d): PlatformLegalDetails => ({
    company: d.company ?? null,
    address: d.address ?? null,
    grievanceOfficer: d.grievance_officer ?? null,
    grievanceEmail: d.grievance_email ?? null,
    supportEmail: d.support_email ?? null,
    supportPhone: d.support_phone ?? null,
  }));

/** Who runs MakerZone and whom to write to, from Super Admin → Settings. */
export async function getPlatformLegalDetails(): Promise<PlatformLegalDetails> {
  const { data, error } = await getSupabaseAdminClient().rpc("platform_legal_details");
  if (error) throw legalError(error);
  const parsed = detailsSchema.safeParse(data);
  if (!parsed.success) throw unexpected("platform_legal_details", parsed.error);
  return parsed.data;
}
