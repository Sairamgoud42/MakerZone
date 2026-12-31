import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { logger } from "@/lib/logger";
import { hashToken } from "@/lib/tokens";
import { sendEmail } from "@/services/email";
import type { Database } from "@/types/database";

import { invitationEmail } from "../emails/invitation-email";
import { getEmailBranding } from "./branding";
import {
  acceptInvitation,
  createInvitation,
  listInvitations,
  previewInvitation,
  resendInvitation,
} from "./invitations";

vi.mock("@/services/email", async (original) => ({
  ...(await original<typeof import("@/services/email")>()),
  sendEmail: vi.fn(),
}));
vi.mock("./branding", async (original) => ({
  ...(await original<typeof import("./branding")>()),
  getEmailBranding: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/env/public", async (original) => ({
  publicEnv: {
    ...(await original<typeof import("@/lib/env/public")>()).publicEnv,
    NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  },
}));

const details = {
  invitation_id: "inv-1",
  tenant_id: "t-1",
  email: "n@example.com",
  tenant_display_name: "Glow Salon",
  inviter_name: "Asha",
  expires_at: "2026-12-07T10:00:00Z",
};
const input = { email: "n@example.com", roleIds: ["r-1"], branchIds: ["b-1"], allBranches: false };
const client = (overrides: Record<string, unknown>) =>
  overrides as unknown as SupabaseClient<Database>;

/** The token in the link that was emailed. */
function emailedToken(): string {
  const sent = vi.mocked(sendEmail).mock.calls[0][0];
  return /#token=([A-Za-z0-9_-]{43})/.exec(sent.text)![1];
}

describe("createInvitation", () => {
  it("stores only the hash of the token that is emailed", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: details, error: null });
    vi.mocked(sendEmail).mockResolvedValue({ id: "em_1" });

    const result = await createInvitation(client({ rpc }), "t-1", input);
    expect(result).toEqual({
      invitationId: "inv-1",
      email: "n@example.com",
      expiresAt: details.expires_at,
      emailSent: true,
    });

    const token = emailedToken();
    expect(rpc).toHaveBeenCalledWith("create_invitation", {
      p_tenant_id: "t-1",
      p_email: "n@example.com",
      p_role_ids: ["r-1"],
      p_branch_ids: ["b-1"],
      p_all_branches: false,
      p_token_hash: hashToken(token),
    });
    expect(JSON.stringify(rpc.mock.calls)).not.toContain(token);
  });

  it("comes from the business, in its branding (Task 12.5)", async () => {
    vi.mocked(getEmailBranding).mockResolvedValueOnce({
      tenantId: "t-1",
      slug: "glow",
      name: "Glow Spa",
      emailFromName: "Glow Spa Team",
      primaryColour: "#0f766e",
      logoVersion: "0123456789ab",
    });
    vi.mocked(sendEmail).mockResolvedValue({ id: "em_1" });
    const rpc = vi.fn().mockResolvedValue({ data: details, error: null });
    await createInvitation(client({ rpc }), "t-1", input);

    expect(getEmailBranding).toHaveBeenCalledWith("t-1");
    const sent = vi.mocked(sendEmail).mock.calls.at(-1)![0];
    expect(sent.subject).toBe("Asha invited you to join Glow Spa");
    expect(sent.fromName).toBe("Glow Spa Team");
    expect(sent.html).toContain("http://localhost:3000/api/branding/glow/logo?v=0123456789ab");
    expect(sent.html).toContain("background:#0f766e");
    expect(sent.html + sent.text + sent.subject).not.toContain("MakerZone");
  });

  it("is MakerZone's plain email when the branding can't be read", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => {});
    vi.mocked(getEmailBranding).mockRejectedValueOnce(new Error("db down"));
    vi.mocked(sendEmail).mockResolvedValue({ id: "em_1" });
    const rpc = vi.fn().mockResolvedValue({ data: details, error: null });
    await expect(createInvitation(client({ rpc }), "t-1", input)).resolves.toMatchObject({
      emailSent: true,
    });
    const sent = vi.mocked(sendEmail).mock.calls.at(-1)![0];
    expect(sent.subject).toBe("Asha invited you to Glow Salon on MakerZone");
    expect(sent.fromName).toBeUndefined();
  });

  it("keeps the invitation when the email fails (it can be resent)", async () => {
    vi.spyOn(logger, "error").mockImplementation(() => {});
    vi.mocked(sendEmail).mockRejectedValue(new Error("resend down"));
    const rpc = vi.fn().mockResolvedValue({ data: details, error: null });
    await expect(createInvitation(client({ rpc }), "t-1", input)).resolves.toMatchObject({
      emailSent: false,
    });
  });

  it.each([
    [
      {
        code: "23505",
        message: 'violates unique constraint "invitations_one_pending_per_email_idx"',
      },
      "CONFLICT",
    ],
    [{ code: "MZ006", message: "member" }, "CONFLICT"],
    [{ code: "MZ007", message: "owner" }, "VALIDATION_FAILED"],
    [{ code: "MZ016", message: "your plan allows 3 active users" }, "QUOTA_EXCEEDED"],
    [{ code: "42501", message: "nope" }, "FORBIDDEN"],
    [{ code: "28000", message: "sign in" }, "UNAUTHENTICATED"],
  ])("maps %o to %s", async (dbError, code) => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: dbError });
    await expect(createInvitation(client({ rpc }), "t-1", input)).rejects.toMatchObject({ code });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("resendInvitation", () => {
  it("rotates the token and sends the new link", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: details, error: null });
    vi.mocked(sendEmail).mockResolvedValue({ id: "em_2" });
    await resendInvitation(client({ rpc }), "inv-1");
    expect(rpc).toHaveBeenCalledWith("resend_invitation", {
      p_invitation_id: "inv-1",
      p_token_hash: hashToken(emailedToken()),
    });
  });

  it("maps resending too soon to RATE_LIMITED", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: null, error: { code: "MZ003", message: "soon" } });
    await expect(resendInvitation(client({ rpc }), "inv-1")).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
  });
});

describe("previewInvitation / acceptInvitation", () => {
  it("looks the invitation up by the token hash", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { ...details, status: "pending" }, error: null });
    const token = "a".repeat(43);
    await expect(previewInvitation(client({ rpc }), token)).resolves.toEqual({
      status: "pending",
      tenantName: "Glow Salon",
      email: "n@example.com",
      inviterName: "Asha",
      expiresAt: details.expires_at,
    });
    expect(rpc).toHaveBeenCalledWith("invitation_preview", { p_token_hash: hashToken(token) });
  });

  it("reports an unknown token as NOT_FOUND", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    await expect(previewInvitation(client({ rpc }), "a".repeat(43))).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it.each([
    ["MZ009", "FORBIDDEN"],
    ["MZ004", "CONFLICT"],
    ["MZ008", "CONFLICT"],
    ["MZ016", "QUOTA_EXCEEDED"],
    ["P0002", "NOT_FOUND"],
  ])("maps accept error %s to %s", async (sqlstate, code) => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code: sqlstate, message: "x" } });
    await expect(acceptInvitation(client({ rpc }), "a".repeat(43))).rejects.toMatchObject({ code });
  });
});

describe("listInvitations", () => {
  it("reports pending invitations past their expiry as expired", async () => {
    const rows = [
      {
        id: "1",
        email: "a@x.co",
        status: "pending",
        role_ids: [],
        branch_ids: [],
        all_branches: true,
        expires_at: "2000-01-01T00:00:00Z",
        send_count: 1,
        created_at: "1999-12-25T00:00:00Z",
      },
      {
        id: "2",
        email: "b@x.co",
        status: "pending",
        role_ids: [],
        branch_ids: [],
        all_branches: true,
        expires_at: "2999-01-01T00:00:00Z",
        send_count: 1,
        created_at: "2026-01-01T00:00:00Z",
      },
    ];
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: rows, error: null }),
    };
    const result = await listInvitations(client({ from: vi.fn().mockReturnValue(query) }), "t-1");
    expect(result.map((r) => r.status)).toEqual(["expired", "pending"]);
    expect(query.eq).toHaveBeenCalledWith("tenant_id", "t-1");
  });
});

describe("invitationEmail", () => {
  it("escapes names in the HTML and links to the accept page", () => {
    const email = invitationEmail({
      to: "n@example.com",
      tenantName: "<Glow> & Co",
      inviterName: "Asha",
      acceptUrl: "http://localhost:3000/invitations/accept#token=abc",
      expiresAt: details.expires_at,
    });
    expect(email.html).toContain("&lt;Glow&gt; &amp; Co");
    expect(email.html).not.toContain("<Glow>");
    expect(email.text).toContain("http://localhost:3000/invitations/accept#token=abc");
    expect(email.subject).toBe("Asha invited you to <Glow> & Co on MakerZone");
  });
});
