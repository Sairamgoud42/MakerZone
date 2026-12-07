/**
 * Task 7.4: booking rules, through the real API and PostgREST. (Branch-scoped
 * admins and branch managers are covered by pgTAP 052.)
 *
 *   Tara owns "Fern" (Main). Uma owns another business.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  DELETE as deletePolicy,
  GET as getPolicy,
  PUT as putPolicy,
} from "@/app/api/v1/booking-policies/[scope]/route";
import { GET as getPolicies } from "@/app/api/v1/booking-policies/route";
import { BOOKING_POLICY_DEFAULTS } from "@/modules/appointments";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  slug,
  userClient,
  type TestUser,
} from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

describe.skipIf(!INTEGRATION)("booking policies", () => {
  let tara: TestUser, uma: TestUser;
  let fern: string, main: string, umasBranch: string;

  const provision = async (user: TestUser, name: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(name.toLowerCase()),
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", created.data)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    return { tenantId: created.data, branchId: branch.data.id };
  };

  beforeAll(async () => {
    [tara, uma] = await Promise.all([createUser("tara"), createUser("uma")]);
    const [f, u] = await Promise.all([provision(tara, "Fern"), provision(uma, "Umas")]);
    fern = f.tenantId;
    main = f.branchId;
    umasBranch = u.branchId;
  });

  const as = (user: TestUser = tara) => ({ token: user.token, tenantId: fern });
  const put = (scope: string, body: unknown, user?: TestUser) =>
    call(putPolicy, `/api/v1/booking-policies/${scope}`, {
      ...as(user),
      method: "PUT",
      params: { scope },
      body,
    });
  const get = (scope: string) =>
    call(getPolicy, `/api/v1/booking-policies/${scope}`, { ...as(), params: { scope } });

  it("starts from the built-in rules, the same as the database's", async () => {
    const res = await call(getPolicies, "/api/v1/booking-policies", as());
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual([
      { id: null, branchId: null, version: 0, ...BOOKING_POLICY_DEFAULTS },
    ]);

    // The first save fills the rules left out from app_private.default_booking_policy.
    const first = await put("business", { maxReschedules: 3 });
    expect(first.status).toBe(200);
    expect(first.json).toEqual({
      id: first.json.id,
      branchId: null,
      version: 1,
      ...BOOKING_POLICY_DEFAULTS,
      maxReschedules: 3,
    });
  });

  it("versions each change and gives a branch its own rules", async () => {
    const second = await put("business", {
      cancelCutoffHours: "48",
      slotIntervalMin: "30",
      reminderHours: "48",
    });
    expect(second.json).toMatchObject({
      version: 2,
      cancelCutoffHours: 48,
      maxReschedules: 3,
      reminderHours: 48,
    });

    expect((await get(main)).json).toMatchObject({ branchId: null, version: 2 });
    const own = await put(main, { minAdvanceMin: 0 });
    expect(own.status).toBe(200);
    expect(own.json).toMatchObject({
      branchId: main,
      version: 1,
      minAdvanceMin: 0,
      cancelCutoffHours: 48,
      reminderHours: 48,
    });

    const list = await call(getPolicies, "/api/v1/booking-policies", as());
    expect((list.json.data as { branchId: string | null }[]).map((p) => p.branchId)).toEqual([
      null,
      main,
    ]);
  });

  it("refuses bad rules", async () => {
    const res = await put("business", { slotIntervalMin: 25, maxAdvanceDays: 0 });
    expect(res.status).toBe(422);
    expect(res.json.error?.code).toBe("VALIDATION_FAILED");
    const reminder = await put("business", { reminderHours: 169 });
    expect(reminder.status).toBe(422);
    expect(reminder.json.error).toMatchObject({
      code: "VALIDATION_FAILED",
      details: { issues: [{ path: "reminderHours", message: "Use 0 to 168 hours (7 days)." }] },
    });
    // Main books 0 minutes to 1 day ahead; a 1-day lead time leaves no window.
    expect((await put(main, { maxAdvanceDays: 1 })).status).toBe(200);
    const window = await put(main, { minAdvanceMin: 1440 });
    expect(window.status).toBe(422);
    expect(window.json.error).toMatchObject({
      message: "The earliest booking must come before the latest.",
    });
    expect((await put("main", {})).status).toBe(422);
  });

  it("lets a branch follow the business again", async () => {
    const cleared = await call(deletePolicy, `/api/v1/booking-policies/${main}`, {
      ...as(),
      method: "DELETE",
      params: { scope: main },
    });
    expect(cleared.status).toBe(204);
    expect((await get(main)).json).toMatchObject({ branchId: null, version: 2 });

    const business = await call(deletePolicy, "/api/v1/booking-policies/business", {
      ...as(),
      method: "DELETE",
      params: { scope: "business" },
    });
    expect(business.status).toBe(422);
  });

  it("keeps the rules inside the business", async () => {
    expect((await put("business", { maxReschedules: 0 }, uma)).status).toBe(403);
    expect((await put(umasBranch, { maxReschedules: 0 })).status).toBe(403);
    const theirs = await call(getPolicies, "/api/v1/booking-policies", {
      token: uma.token,
      tenantId: fern,
    });
    expect(theirs.status).toBe(403);
  });
});
