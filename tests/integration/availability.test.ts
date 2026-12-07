/**
 * Task 7.5: free start times, through the real API and PostgREST. (The
 * engine's rules, time zones and daylight saving are covered by pgTAP 053.)
 *
 *   Tara owns "Fern": Asha and Ravi do massages at Main on Mondays.
 *   Uma owns another business.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as getAvailability } from "@/app/api/v1/availability/route";
import { PUT as putServiceStaff } from "@/app/api/v1/services/[id]/staff/route";
import { POST as postService } from "@/app/api/v1/services/route";
import { PUT as putSchedule } from "@/app/api/v1/staff/[id]/schedules/route";
import { POST as postStaff } from "@/app/api/v1/staff/route";
import { slotTime, type Slot } from "@/modules/appointments";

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

/** A Monday, ahead whenever this runs. */
const MONDAY = "2030-01-07";

describe.skipIf(!INTEGRATION)("availability", () => {
  let tara: TestUser, uma: TestUser;
  let fern: string, umas: string;
  let main: string;
  let asha: string, ravi: string, massage: string;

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
  const addStaff = async (name: string) => {
    const res = await call(postStaff, "/api/v1/staff", {
      token: tara.token,
      tenantId: fern,
      method: "POST",
      body: { displayName: name, branchIds: [main] },
    });
    expect(res.status).toBe(201);
    return res.json.id as string;
  };
  const setHours = async (staffId: string, start: string, end: string) => {
    const res = await call(putSchedule, `/api/v1/staff/${staffId}/schedules`, {
      token: tara.token,
      tenantId: fern,
      method: "PUT",
      params: { id: staffId },
      body: { hours: [{ weekday: "mon", branchId: main, start, end }], breaks: [] },
    });
    expect(res.status).toBe(204);
  };

  beforeAll(async () => {
    [tara, uma] = await Promise.all([createUser("tara"), createUser("uma")]);
    const [f, u] = await Promise.all([provision(tara, "Fern"), provision(uma, "Umas")]);
    fern = f.tenantId;
    umas = u.tenantId;
    main = f.branchId;
    // Main on the business's clock.
    const zone = await adminClient()
      .from("tenant_branches")
      .update({ timezone: null })
      .eq("id", main);
    if (zone.error) throw zone.error;

    [asha, ravi] = await Promise.all([addStaff("Asha"), addStaff("Ravi")]);
    const service = await call(postService, "/api/v1/services", {
      token: tara.token,
      tenantId: fern,
      method: "POST",
      body: { name: "Massage", durationMin: "60", price: "1500" },
    });
    expect(service.status).toBe(201);
    massage = service.json.id as string;
    // Ravi's massage takes 30 minutes.
    const linked = await call(putServiceStaff, `/api/v1/services/${massage}/staff`, {
      token: tara.token,
      tenantId: fern,
      method: "PUT",
      params: { id: massage },
      body: { staff: [{ staffId: asha }, { staffId: ravi, durationOverride: 30 }] },
    });
    expect(linked.status).toBe(204);
    await setHours(asha, "09:00", "11:00");
    await setHours(ravi, "10:00", "11:00");
  });

  const find = (query: Record<string, string>, user: TestUser = tara, tenantId = fern) =>
    call(getAvailability, `/api/v1/availability?${new URLSearchParams(query)}`, {
      token: user.token,
      tenantId,
    });
  const times = (data: unknown) =>
    (data as Slot[]).map(
      (s) => `${slotTime(s.localStart)} ${s.staffId === asha ? "Asha" : "Ravi"}`,
    );

  it("lists everyone's free start times by time, on the branch's clock", async () => {
    const res = await find({ branchId: main, serviceId: massage, date: MONDAY });
    expect(res.status).toBe(200);
    expect(res.json.timeZone).toBe("Asia/Kolkata");
    expect(times(res.json.data)).toEqual([
      "09:00 Asha",
      "09:15 Asha",
      "09:30 Asha",
      "09:45 Asha",
      "10:00 Asha",
      "10:00 Ravi",
      "10:15 Ravi",
      "10:30 Ravi",
    ]);
    const [first] = res.json.data as Slot[];
    expect(first).toMatchObject({
      localStart: `${MONDAY}T09:00:00`,
      staffId: asha,
      resourceId: null,
    });
    expect(new Date(first.startAt).toISOString()).toBe("2030-01-07T03:30:00.000Z");
    expect(new Date(first.endAt).toISOString()).toBe("2030-01-07T04:30:00.000Z");
  });

  it("for one staff member, with their own duration", async () => {
    const res = await find({ branchId: main, serviceId: massage, date: MONDAY, staffId: ravi });
    expect(res.status).toBe(200);
    expect(times(res.json.data)).toEqual(["10:00 Ravi", "10:15 Ravi", "10:30 Ravi"]);
    const [first] = res.json.data as Slot[];
    expect(new Date(first.endAt).getTime() - new Date(first.startAt).getTime()).toBe(30 * 60_000);
  });

  it("online, within the booking rules' window only", async () => {
    const res = await find({ branchId: main, serviceId: massage, date: MONDAY, online: "true" });
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual([]);
  });

  it("checks the query", async () => {
    const missing = await find({ branchId: main, date: MONDAY });
    expect(missing.status).toBe(422);
    expect(missing.json.error).toMatchObject({ code: "VALIDATION_FAILED" });
    const badDate = await find({ branchId: main, serviceId: massage, date: "2030-02-30" });
    expect(badDate.status).toBe(422);
    const unknown = await find({ branchId: main, serviceId: crypto.randomUUID(), date: MONDAY });
    expect(unknown.status).toBe(404);
  });

  it("is for the business's own people and branches", async () => {
    expect((await find({ branchId: main, serviceId: massage, date: MONDAY }, uma)).status).toBe(
      403,
    );
    expect(
      (await find({ branchId: main, serviceId: massage, date: MONDAY }, uma, umas)).status,
    ).toBe(403);
  });
});
