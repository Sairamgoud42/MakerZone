import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { auditService } from "./audit-service";

function ctx(result: { data: unknown; error: unknown }) {
  const rpc = vi.fn().mockResolvedValue(result);
  return {
    rpc,
    ctx: {
      client: { rpc } as unknown as SupabaseClient<Database>,
      tenant: { id: "t-1" },
      meta: { ip: "203.0.113.7", userAgent: "ua", requestId: "r-1" },
    },
  };
}

describe("auditService.record", () => {
  it("writes through write_audit_log with the request metadata", async () => {
    const c = ctx({ data: "log-1", error: null });
    await expect(
      auditService.record(c.ctx, {
        action: "customer.exported",
        entityType: "customer",
        changes: { rows: 10 },
      }),
    ).resolves.toBe("log-1");
    expect(c.rpc).toHaveBeenCalledWith("write_audit_log", {
      p_tenant_id: "t-1",
      p_action: "customer.exported",
      p_entity_type: "customer",
      p_entity_id: undefined,
      p_changes: { rows: 10 },
      p_ip: "203.0.113.7",
      p_user_agent: "ua",
      p_request_id: "r-1",
    });
  });

  it("refuses malformed actions before calling the database", async () => {
    const c = ctx({ data: null, error: null });
    await expect(
      auditService.record(c.ctx, { action: "Exported", entityType: "customer" }),
    ).rejects.toMatchObject({ code: "INTERNAL" });
    expect(c.rpc).not.toHaveBeenCalled();
  });

  it("fails when the row cannot be written", async () => {
    const c = ctx({ data: null, error: { code: "42501", message: "not a member" } });
    await expect(
      auditService.record(c.ctx, { action: "customer.exported", entityType: "customer" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
