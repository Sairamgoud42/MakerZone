import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { isAppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { acceptLegalSchema, LEGAL_VERSIONS, legalDate } from "../legal";
import { acceptLegalDocuments, getLegalStatus, getPlatformLegalDetails } from "./legal";

const adminRpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc: adminRpc }) }));

const client = (reply: { data?: unknown; error?: unknown }) => {
  const rpc = vi.fn().mockResolvedValue({ data: reply.data ?? null, error: reply.error ?? null });
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

const STATUS = {
  documents: [
    {
      kind: "privacy",
      title: "Privacy Policy",
      version: "2026-12-31",
      accepted_version: null,
      accepted_at: null,
    },
    {
      kind: "terms",
      title: "Terms of Service",
      version: "2026-12-31",
      accepted_version: "2026-12-31",
      accepted_at: "2027-01-19T09:00:00+00:00",
    },
  ],
  needs_acceptance: true,
};

beforeEach(() => {
  adminRpc.mockReset();
});

describe("legal documents", () => {
  it("dates each version", () => {
    expect(legalDate(LEGAL_VERSIONS.terms)).toBe("31 December 2026");
  });

  it("accepts exactly the two documents' versions", () => {
    expect(acceptLegalSchema.safeParse(LEGAL_VERSIONS).success).toBe(true);
    expect(acceptLegalSchema.safeParse({ terms: "2026-12-31" }).success).toBe(false);
    expect(acceptLegalSchema.safeParse({ ...LEGAL_VERSIONS, cookies: "2026-12-31" }).success).toBe(
      false,
    );
    expect(acceptLegalSchema.safeParse({ terms: "latest", privacy: "2026-12-31" }).success).toBe(
      false,
    );
  });

  it("reads what the user accepted", async () => {
    const { rpc, client: c } = client({ data: STATUS });
    const status = await getLegalStatus(c);
    expect(rpc).toHaveBeenCalledWith("legal_status");
    expect(status.needsAcceptance).toBe(true);
    expect(status.documents[1]).toEqual({
      kind: "terms",
      title: "Terms of Service",
      version: "2026-12-31",
      acceptedVersion: "2026-12-31",
      acceptedAt: "2027-01-19T09:00:00+00:00",
    });
  });

  it("accepts the versions shown, and refuses older ones", async () => {
    const { rpc, client: c } = client({ data: { ...STATUS, needs_acceptance: false } });
    await expect(acceptLegalDocuments(c, LEGAL_VERSIONS)).resolves.toMatchObject({
      needsAcceptance: false,
    });
    expect(rpc).toHaveBeenCalledWith("accept_legal_documents", { p_versions: LEGAL_VERSIONS });

    const stale = client({
      error: { code: "MZ042", message: "These aren't the current versions." },
    });
    let error: unknown;
    try {
      await acceptLegalDocuments(stale.client, LEGAL_VERSIONS);
    } catch (e) {
      error = e;
    }
    expect(isAppError(error) && error.code).toBe("CONFLICT");
  });

  it("reads the platform's details, blanks as null", async () => {
    adminRpc.mockResolvedValue({
      data: {
        company: "MakerZone Pvt Ltd",
        address: null,
        grievance_officer: null,
        grievance_email: "privacy@makerzone.in",
        support_email: "help@makerzone.in",
      },
      error: null,
    });
    await expect(getPlatformLegalDetails()).resolves.toEqual({
      company: "MakerZone Pvt Ltd",
      address: null,
      grievanceOfficer: null,
      grievanceEmail: "privacy@makerzone.in",
      supportEmail: "help@makerzone.in",
      supportPhone: null,
    });
  });
});
