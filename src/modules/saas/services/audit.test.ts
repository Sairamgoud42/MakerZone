import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { listAuditQuerySchema } from "../validations";
import { listAuditLogs } from "./audit";

const client = (result: { data: unknown; error: unknown }) => {
  const rpc = vi.fn().mockResolvedValue(result);
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

const row = {
  id: "l-1",
  occurred_at: "2026-12-01T10:00:00Z",
  tenant_id: "t-1",
  tenant_slug: "glow",
  tenant_name: "Glow",
  actor_type: "platform_admin",
  actor_id: "u-1",
  actor_email: "p@example.com",
  action: "tenant.suspended",
  entity_type: "tenant",
  entity_id: "t-1",
  changes: { reason: "Spam" },
  ip: "203.0.113.7",
  user_agent: null,
  request_id: "r-1",
};

describe("listAuditQuerySchema", () => {
  it("drops empty filters and reads the views checkbox", () => {
    expect(listAuditQuerySchema.parse({ business: "", action: "tenant.", views: "true" })).toEqual({
      business: undefined,
      actor: undefined,
      action: "tenant.",
      from: undefined,
      to: undefined,
      scope: undefined,
      views: true,
      limit: 50,
    });
  });

  it("rejects dates that are not days", () => {
    expect(listAuditQuerySchema.safeParse({ from: "yesterday" }).success).toBe(false);
  });
});

describe("listAuditLogs", () => {
  it("turns inclusive days into an India-time range", async () => {
    const c = client({ data: { data: [], next_cursor: null }, error: null });
    await listAuditLogs(
      c.client,
      listAuditQuerySchema.parse({ from: "2026-12-01", to: "2026-12-31" }),
    );
    expect(c.rpc).toHaveBeenCalledWith(
      "admin_list_audit_logs",
      expect.objectContaining({
        p_from: "2026-12-01T00:00:00+05:30",
        p_to: "2027-01-01T00:00:00+05:30",
        p_include_views: false,
      }),
    );
  });

  it("maps entries", async () => {
    const c = client({ data: { data: [row], next_cursor: "x|y" }, error: null });
    const page = await listAuditLogs(c.client, listAuditQuerySchema.parse({}));
    expect(page.nextCursor).toBe("x|y");
    expect(page.data[0]).toMatchObject({
      action: "tenant.suspended",
      tenant: { id: "t-1", name: "Glow" },
      actorEmail: "p@example.com",
      changes: { reason: "Spam" },
    });
  });

  it("reports an unknown business", async () => {
    const c = client({
      data: null,
      error: { code: "P0002", message: "no business with the address x" },
    });
    await expect(
      listAuditLogs(c.client, listAuditQuerySchema.parse({ business: "x" })),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
