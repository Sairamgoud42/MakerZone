import { describe, expect, it } from "vitest";

import { resolveActiveContext, type Workspace } from "./active-context";

const branch = (id: string, isDefault = false) => ({ id, name: id, code: id, isDefault });
const workspace = (tenantId: string, over: Partial<Workspace> = {}): Workspace => ({
  tenantId,
  membershipId: `m-${tenantId}`,
  slug: tenantId,
  displayName: tenantId,
  businessType: "salon",
  tenantStatus: "active",
  isOwner: false,
  allBranches: true,
  roles: ["staff"],
  branches: [branch(`${tenantId}-main`, true), branch(`${tenantId}-north`)],
  ...over,
});

const one = workspace("t1");
const two = workspace("t2", { allBranches: false, branches: [branch("t2-north")] });
const suspended = workspace("t3", { tenantStatus: "suspended" });
const all = [suspended, one, two];

const remembered = (tenantId: string | null, branchId: string | null = null) => ({
  tenantId,
  branchId,
  explicit: false,
});
const explicit = (tenantId: string, branchId: string | null = null) => ({
  tenantId,
  branchId,
  explicit: true,
});

describe("resolveActiveContext", () => {
  it("defaults to the first active business and its default branch", () => {
    expect(resolveActiveContext(all, remembered(null))).toEqual({
      tenantId: "t1",
      branchId: "t1-main",
    });
  });

  it("uses the chosen business and branch", () => {
    expect(resolveActiveContext(all, explicit("t1", "t1-north"))).toEqual({
      tenantId: "t1",
      branchId: "t1-north",
    });
  });

  it("uses the first assigned branch when the default is out of scope", () => {
    expect(resolveActiveContext(all, explicit("t2"))).toEqual({
      tenantId: "t2",
      branchId: "t2-north",
    });
  });

  it("has no branch when the member has none", () => {
    expect(resolveActiveContext([workspace("t4", { branches: [] })], remembered(null))).toEqual({
      tenantId: "t4",
      branchId: null,
    });
  });

  it("returns null without an active workspace", () => {
    expect(resolveActiveContext([], remembered(null))).toBeNull();
    expect(resolveActiveContext([suspended], remembered(null))).toBeNull();
  });

  describe("explicit choices must be usable", () => {
    it("rejects a business the user is not a member of", () => {
      expect(() => resolveActiveContext(all, explicit("t9"))).toThrow(
        expect.objectContaining({ code: "NOT_A_MEMBER" }),
      );
    });

    it("rejects a suspended business", () => {
      expect(() => resolveActiveContext(all, explicit("t3"))).toThrow(
        expect.objectContaining({ code: "FORBIDDEN", message: "This business is suspended." }),
      );
    });

    it("rejects a branch outside the member's scope", () => {
      expect(() => resolveActiveContext(all, explicit("t2", "t2-main"))).toThrow(
        expect.objectContaining({ code: "FORBIDDEN" }),
      );
      expect(() => resolveActiveContext(all, explicit("t2", "t1-main"))).toThrow(
        expect.objectContaining({ code: "FORBIDDEN" }),
      );
    });
  });

  describe("remembered choices fall back", () => {
    it("falls back from a business the user left", () => {
      expect(resolveActiveContext(all, remembered("t9", "t9-main"))).toEqual({
        tenantId: "t1",
        branchId: "t1-main",
      });
    });

    it("falls back from a suspended business", () => {
      expect(resolveActiveContext(all, remembered("t3"))).toMatchObject({ tenantId: "t1" });
    });

    it("keeps the business but falls back from a branch out of scope", () => {
      expect(resolveActiveContext(all, remembered("t2", "t2-main"))).toEqual({
        tenantId: "t2",
        branchId: "t2-north",
      });
    });
  });
});
