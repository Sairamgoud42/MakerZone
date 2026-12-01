import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { listModules, setModuleDependency, updateModule } from "./modules";

const client = (result: { data: unknown; error: unknown }) => {
  const rpc = vi.fn().mockResolvedValue(result);
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

describe("listModules", () => {
  it("maps the catalogue", async () => {
    const c = client({
      data: [
        {
          key: "appointments",
          name: "Appointment Management",
          description: null,
          kind: "sellable",
          release: "MVP",
          is_active: true,
          is_core: false,
          requires: [{ key: "core", type: "hard" }],
          required_by: [{ key: "salon", type: "hard" }],
          plans: ["starter", "growth"],
          tenants_entitled: 2,
          tenants_enabled: 1,
        },
      ],
      error: null,
    });
    await expect(listModules(c.client)).resolves.toEqual([
      expect.objectContaining({
        key: "appointments",
        isActive: true,
        requiredBy: [{ key: "salon", type: "hard" }],
        tenantsEntitled: 2,
      }),
    ]);
  });
});

describe("updateModule", () => {
  it("sends only the fields given, in database names", async () => {
    const c = client({ data: { businesses_recomputed: 3 }, error: null });
    await expect(updateModule(c.client, "crm", { isActive: false })).resolves.toEqual({
      businessesRecomputed: 3,
    });
    expect(c.rpc).toHaveBeenCalledWith("admin_update_module", {
      p_key: "crm",
      p_changes: { is_active: false },
    });
  });

  it("explains why a needed module cannot be switched off", async () => {
    const c = client({
      data: null,
      error: { code: "MZ006", message: "still needed by: Clinic, Salon" },
    });
    await expect(updateModule(c.client, "appointments", { isActive: false })).rejects.toMatchObject(
      {
        code: "CONFLICT",
        message: expect.stringContaining("still needed by: Clinic, Salon"),
      },
    );
  });
});

describe("setModuleDependency", () => {
  it("removes a dependency with a null type", async () => {
    const c = client({ data: { businesses_recomputed: 0 }, error: null });
    await setModuleDependency(c.client, "appointments", "crm", null);
    expect(c.rpc).toHaveBeenCalledWith("admin_set_module_dependency", {
      p_key: "appointments",
      p_requires: "crm",
      p_type: null,
    });
  });

  it("reports a loop as a validation error", async () => {
    const c = client({
      data: null,
      error: { code: "MZ011", message: "that would make a dependency loop" },
    });
    await expect(
      setModuleDependency(c.client, "crm", "appointments", "hard"),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      message: "That would make a dependency loop.",
    });
  });
});
