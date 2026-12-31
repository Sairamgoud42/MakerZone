import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import {
  listWorkspaces,
  preferWorkspace,
  readActiveContextCookies,
  switchActiveContext,
  writeActiveContextCookies,
} from "./workspaces";

const store = vi.hoisted(() => ({
  values: new Map<string, string>(),
  set: vi.fn(),
  delete: vi.fn(),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      store.values.has(name) ? { name, value: store.values.get(name) } : undefined,
    set: store.set,
    delete: store.delete,
  }),
}));

const T1 = "6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11";
const B1 = "0b5d1c2e-3f4a-4b6c-8d7e-9f0a1b2c3d4e";
const B2 = "1b5d1c2e-3f4a-4b6c-8d7e-9f0a1b2c3d4e";

const row = {
  tenant_id: T1,
  membership_id: "m-1",
  slug: "glow",
  display_name: "Glow Salon",
  business_type: "salon",
  tenant_status: "active",
  is_owner: true,
  all_branches: true,
  roles: ["owner"],
  branches: [
    { id: B1, name: "Main", code: "MAIN", is_default: true },
    { id: B2, name: "North", code: "NORTH", is_default: false },
  ],
};

const client = (data: unknown, error: unknown = null) =>
  ({ rpc: vi.fn().mockResolvedValue({ data, error }) }) as unknown as SupabaseClient<Database>;

beforeEach(() => {
  store.values.clear();
  store.set.mockClear();
  store.delete.mockClear();
});

describe("listWorkspaces", () => {
  it("maps my_workspaces() rows", async () => {
    await expect(listWorkspaces(client([row]))).resolves.toEqual([
      {
        tenantId: T1,
        membershipId: "m-1",
        slug: "glow",
        displayName: "Glow Salon",
        businessType: "salon",
        tenantStatus: "active",
        isOwner: true,
        allBranches: true,
        roles: ["owner"],
        branches: [
          { id: B1, name: "Main", code: "MAIN", isDefault: true },
          { id: B2, name: "North", code: "NORTH", isDefault: false },
        ],
      },
    ]);
  });

  it("fails loudly on an unexpected shape", async () => {
    await expect(listWorkspaces(client([{ tenant_id: T1 }]))).rejects.toMatchObject({
      code: "INTERNAL",
    });
  });

  it("maps database errors", async () => {
    await expect(
      listWorkspaces(client(null, { code: "28000", message: "sign in" })),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });
});

describe("switchActiveContext", () => {
  it("returns the checked context", async () => {
    await expect(
      switchActiveContext(client([row]), { tenantId: T1, branchId: B2 }),
    ).resolves.toEqual({ tenantId: T1, branchId: B2 });
  });

  it("rejects a business the user does not belong to", async () => {
    await expect(
      switchActiveContext(client([]), { tenantId: T1, branchId: null }),
    ).rejects.toMatchObject({ code: "NOT_A_MEMBER" });
  });
});

describe("active context cookies", () => {
  it("are written httpOnly and read back", async () => {
    await writeActiveContextCookies({ tenantId: T1, branchId: B1 });
    expect(store.set).toHaveBeenCalledWith(
      "mz_tenant",
      T1,
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/" }),
    );
    expect(store.set).toHaveBeenCalledWith("mz_branch", B1, expect.anything());

    store.values.set("mz_tenant", T1).set("mz_branch", B1);
    await expect(readActiveContextCookies()).resolves.toEqual({
      tenantId: T1,
      branchId: B1,
      explicit: false,
    });
  });

  it("drops the branch cookie when there is no branch", async () => {
    await writeActiveContextCookies({ tenantId: T1, branchId: null });
    expect(store.delete).toHaveBeenCalledWith("mz_branch");
  });
});

describe("preferWorkspace (a business's team sign-in, Task 12.5)", () => {
  const T2 = "7f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11";

  it("opens the business, at its default branch, for someone who works there", async () => {
    store.values.set("mz_tenant", T2);
    await preferWorkspace(client([row, { ...row, tenant_id: T2, slug: "other" }]), T1);
    expect(store.set).toHaveBeenCalledWith("mz_tenant", T1, expect.anything());
    expect(store.set).toHaveBeenCalledWith("mz_branch", B1, expect.anything());
  });

  it("keeps the remembered choice for anyone else", async () => {
    store.values.set("mz_tenant", T2);
    await preferWorkspace(client([{ ...row, tenant_id: T2 }]), T1);
    expect(store.set).not.toHaveBeenCalled();
  });

  it("keeps a suspended business closed", async () => {
    await preferWorkspace(client([{ ...row, tenant_status: "suspended" }]), T1);
    expect(store.set).not.toHaveBeenCalled();
  });

  it("leaves the branch alone when the business is already the open one", async () => {
    store.values.set("mz_tenant", T1).set("mz_branch", B2);
    const c = client([row]);
    await preferWorkspace(c, T1);
    expect(store.set).not.toHaveBeenCalled();
    expect(c.rpc).not.toHaveBeenCalled();
  });
});
