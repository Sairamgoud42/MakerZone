import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { switchModule } from "./modules";

const entitled = (...keys: string[]) =>
  Object.fromEntries(keys.map((k) => [k, { features: {}, limits: {} }]));

function ctx(enabled: string[]) {
  const rpc = vi.fn().mockResolvedValue({ data: ["core", ...enabled], error: null });
  return {
    rpc,
    ctx: {
      client: { rpc } as unknown as SupabaseClient<Database>,
      tenant: { id: "t-1", slug: "t", displayName: "T", status: "active" },
      entitlements: entitled("core", "appointments", "crm", "salon"),
      enabledModules: new Set(["core", ...enabled]),
    },
  };
}

async function caught(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected a rejection");
}

describe("switchModule", () => {
  it("sends the new set and reports what came with it", async () => {
    const c = ctx([]);
    const result = await switchModule(c.ctx, "salon", true);
    expect(c.rpc).toHaveBeenCalledWith("set_enabled_modules", {
      p_tenant_id: "t-1",
      p_module_keys: ["appointments", "salon"],
    });
    expect(result).toMatchObject({ key: "salon", enabled: true, alsoOn: ["appointments"] });
  });

  it("refuses to turn off a module that is needed, without calling the database", async () => {
    const c = ctx(["appointments", "salon"]);
    const error = await caught(switchModule(c.ctx, "appointments", false));
    expect(isAppError(error) && error.code).toBe("CONFLICT");
    expect(isAppError(error) && error.message).toBe(
      "Salon Management needs this module. Turn it off first.",
    );
    expect(c.rpc).not.toHaveBeenCalled();
  });

  it("refuses modules outside the plan", async () => {
    const error = await caught(switchModule(ctx([]).ctx, "inventory", true));
    expect(isAppError(error) && error.code).toBe("FORBIDDEN");
  });

  it("does not know made-up modules", async () => {
    const error = await caught(switchModule(ctx([]).ctx, "teleport", true));
    expect(isAppError(error) && error.code).toBe("NOT_FOUND");
  });
});
