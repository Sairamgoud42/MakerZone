/**
 * Task 7.2: working hours, breaks, leave and holidays, through the real API
 * and PostgREST. (Branch managers and the Staff role are covered by pgTAP 049
 * and 050.)
 *
 *   Tara owns "Fern": Asha and Ravi at Main. Uma owns another business with Ben.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  DELETE as deleteHoliday,
  GET as getHoliday,
  PATCH as patchHoliday,
} from "@/app/api/v1/holidays/[id]/route";
import { GET as getHolidays, POST as postHoliday } from "@/app/api/v1/holidays/route";
import { GET as getAllLeave } from "@/app/api/v1/staff-leaves/route";
import { DELETE as deleteBreak } from "@/app/api/v1/staff/[id]/breaks/[breakId]/route";
import { GET as getBreaks, POST as postBreak } from "@/app/api/v1/staff/[id]/breaks/route";
import { PATCH as patchLeave } from "@/app/api/v1/staff/[id]/leaves/[leaveId]/route";
import { GET as getLeave, POST as postLeave } from "@/app/api/v1/staff/[id]/leaves/route";
import { GET as getSchedule, PUT as putSchedule } from "@/app/api/v1/staff/[id]/schedules/route";
import { POST as postStaff } from "@/app/api/v1/staff/route";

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

describe.skipIf(!INTEGRATION)("staff availability", () => {
  let tara: TestUser, uma: TestUser;
  let fern: string, umas: string;
  let main: string, umasBranch: string;
  let asha: string, ravi: string, ben: string;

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
  const addStaff = async (user: TestUser, tenantId: string, branchId: string, name: string) => {
    const res = await call(postStaff, "/api/v1/staff", {
      token: user.token,
      tenantId,
      method: "POST",
      body: { displayName: name, branchIds: [branchId] },
    });
    expect(res.status).toBe(201);
    return res.json.id as string;
  };

  beforeAll(async () => {
    [tara, uma] = await Promise.all([createUser("tara"), createUser("uma")]);
    const [f, u] = await Promise.all([provision(tara, "Fern"), provision(uma, "Umas")]);
    fern = f.tenantId;
    umas = u.tenantId;
    main = f.branchId;
    umasBranch = u.branchId;
    [asha, ravi, ben] = await Promise.all([
      addStaff(tara, fern, main, "Asha"),
      addStaff(tara, fern, main, "Ravi"),
      addStaff(uma, umas, umasBranch, "Ben"),
    ]);
  });

  const as = (user: TestUser = tara, tenantId = fern) => ({ token: user.token, tenantId });

  describe("working hours", () => {
    const put = (staffId: string, body: unknown, user?: TestUser) =>
      call(putSchedule, `/api/v1/staff/${staffId}/schedules`, {
        ...as(user),
        method: "PUT",
        params: { id: staffId },
        body,
      });
    const get = (staffId: string, user?: TestUser) =>
      call(getSchedule, `/api/v1/staff/${staffId}/schedules`, {
        ...as(user),
        params: { id: staffId },
      });

    it("replaces and reads the week, Monday first", async () => {
      const res = await put(asha, {
        hours: [
          { weekday: "tue", branchId: main, start: "10:00", end: "19:00" },
          { weekday: "mon", branchId: main, start: "14:00", end: "18:00" },
          { weekday: "mon", branchId: main, start: "09:00", end: "13:00" },
        ],
        breaks: [{ weekday: "tue", start: "13:00", end: "13:30" }],
      });
      expect(res.status).toBe(204);
      const read = await get(asha);
      expect(read.status).toBe(200);
      expect(read.json).toEqual({
        hours: [
          { weekday: "mon", branchId: main, start: "09:00", end: "13:00" },
          { weekday: "mon", branchId: main, start: "14:00", end: "18:00" },
          { weekday: "tue", branchId: main, start: "10:00", end: "19:00" },
        ],
        breaks: [{ weekday: "tue", start: "13:00", end: "13:30" }],
      });
    });

    it("refuses overlapping shifts and branches they don't work at", async () => {
      const overlap = await put(asha, {
        hours: [
          { weekday: "mon", branchId: main, start: "09:00", end: "13:00" },
          { weekday: "mon", branchId: main, start: "12:00", end: "18:00" },
        ],
        breaks: [],
      });
      expect(overlap.status).toBe(422);
      const elsewhere = await put(asha, {
        hours: [{ weekday: "wed", branchId: umasBranch, start: "09:00", end: "13:00" }],
        breaks: [],
      });
      expect(elsewhere.status).toBe(422);
      expect(elsewhere.json.error).toMatchObject({
        code: "VALIDATION_FAILED",
        message: "Shift 1: choose a branch they work at.",
      });
      expect((await get(asha)).json.hours).toHaveLength(3);
    });

    it("is not found for another business's staff, forbidden to outsiders", async () => {
      expect((await put(ben, { hours: [], breaks: [] })).status).toBe(404);
      expect((await get(ben)).status).toBe(404);
      expect((await get(asha, uma)).status).toBe(403);
      expect((await put(asha, { hours: [], breaks: [] }, uma)).status).toBe(403);
    });
  });

  describe("one-off breaks", () => {
    const post = (staffId: string, body: unknown) =>
      call(postBreak, `/api/v1/staff/${staffId}/breaks`, {
        ...as(),
        method: "POST",
        params: { id: staffId },
        body,
      });
    const list = async (staffId: string) => {
      const res = await call(getBreaks, `/api/v1/staff/${staffId}/breaks?from=2027-01-01`, {
        ...as(),
        params: { id: staffId },
      });
      expect(res.status).toBe(200);
      return res.json.data as Record<string, unknown>[];
    };

    it("adds, refuses an overlap, lists and removes", async () => {
      const added = await post(asha, {
        date: "2027-01-08",
        start: "15:00",
        end: "16:00",
        reason: "Bank",
      });
      expect(added.status).toBe(201);
      const id = added.json.id as string;
      expect(added.json).toEqual({
        id,
        staffId: asha,
        date: "2027-01-08",
        start: "15:00",
        end: "16:00",
        reason: "Bank",
      });

      const overlap = await post(asha, { date: "2027-01-08", start: "15:30", end: "16:30" });
      expect(overlap.status).toBe(422);
      expect(overlap.json.error).toMatchObject({
        message: "This overlaps another break that day.",
      });
      expect(await list(asha)).toHaveLength(1);
      expect(await list(ravi)).toEqual([]);

      const wrongPerson = await call(deleteBreak, `/api/v1/staff/${ravi}/breaks/${id}`, {
        ...as(),
        method: "DELETE",
        params: { id: ravi, breakId: id },
      });
      expect(wrongPerson.status).toBe(404);
      const removed = await call(deleteBreak, `/api/v1/staff/${asha}/breaks/${id}`, {
        ...as(),
        method: "DELETE",
        params: { id: asha, breakId: id },
      });
      expect(removed.status).toBe(204);
      expect(await list(asha)).toEqual([]);
    });
  });

  describe("leave", () => {
    const post = (staffId: string, body: unknown, user?: TestUser, tenantId?: string) =>
      call(postLeave, `/api/v1/staff/${staffId}/leaves`, {
        ...as(user, tenantId),
        method: "POST",
        params: { id: staffId },
        body,
      });
    const patch = (staffId: string, leaveId: string, body: unknown) =>
      call(patchLeave, `/api/v1/staff/${staffId}/leaves/${leaveId}`, {
        ...as(),
        method: "PATCH",
        params: { id: staffId, leaveId },
        body,
      });
    let ashaLeave: string;

    it("records leave the owner approves at once, and refuses an overlap", async () => {
      const res = await post(asha, {
        startDate: "2027-01-04",
        endDate: "2027-01-05",
        leaveType: "casual",
        note: "Wedding",
      });
      expect(res.status).toBe(201);
      ashaLeave = res.json.id as string;
      expect(res.json).toMatchObject({
        staffId: asha,
        startAt: "2027-01-04T00:00:00",
        endAt: "2027-01-06T00:00:00",
        leaveType: "casual",
        status: "approved",
        note: "Wedding",
      });

      const overlap = await post(asha, { startDate: "2027-01-05", leaveType: "sick" });
      expect(overlap.status).toBe(409);
      expect(overlap.json.error).toMatchObject({
        code: "CONFLICT",
        message: "This overlaps leave they already have.",
      });

      const part = await post(ravi, {
        startDate: "2027-01-04",
        startTime: "14:00",
        endTime: "18:00",
        leaveType: "other",
      });
      expect(part.status).toBe(201);
      expect(part.json).toMatchObject({
        startAt: "2027-01-04T14:00:00",
        endAt: "2027-01-04T18:00:00",
      });

      const backwards = await post(asha, {
        startDate: "2027-02-10",
        endDate: "2027-02-09",
        leaveType: "casual",
      });
      expect(backwards.status).toBe(422);
    });

    it("lists one person's leave and everyone's", async () => {
      const mine = await call(getLeave, `/api/v1/staff/${asha}/leaves`, {
        ...as(),
        params: { id: asha },
      });
      expect(mine.status).toBe(200);
      expect(mine.json.data).toHaveLength(1);

      const all = await call(
        getAllLeave,
        "/api/v1/staff-leaves?status=approved&from=2027-01-01&to=2027-01-31",
        as(),
      );
      expect(all.status).toBe(200);
      expect((all.json.data as { staffId: string }[]).map((l) => l.staffId)).toEqual([asha, ravi]);
      const later = await call(getAllLeave, "/api/v1/staff-leaves?from=2027-01-07", as());
      expect(later.json.data).toEqual([]);
    });

    it("cancels leave, after which it stays cancelled", async () => {
      expect((await patch(ravi, ashaLeave, { status: "cancelled" })).status).toBe(404);
      const cancelled = await patch(asha, ashaLeave, {
        status: "cancelled",
        note: "Plans changed",
      });
      expect(cancelled.status).toBe(200);
      expect(cancelled.json).toMatchObject({ status: "cancelled", decisionNote: "Plans changed" });

      const again = await patch(asha, ashaLeave, { status: "approved" });
      expect(again.status).toBe(422);
      expect(again.json.error).toMatchObject({ message: "This leave is already cancelled." });

      expect((await post(asha, { startDate: "2027-01-05", leaveType: "sick" })).status).toBe(201);
    });

    it("keeps leave inside the business", async () => {
      const theirs = await post(asha, { startDate: "2027-03-01", leaveType: "casual" }, uma, umas);
      expect(theirs.status).toBe(404);
      expect((await post(ben, { startDate: "2027-03-01", leaveType: "casual" })).status).toBe(404);
      const outsider = await call(getAllLeave, "/api/v1/staff-leaves", as(uma));
      expect(outsider.status).toBe(403);
      const own = await call(getAllLeave, "/api/v1/staff-leaves", as(uma, umas));
      expect(own.json.data).toEqual([]);
    });
  });

  describe("holidays", () => {
    const post = (body: unknown) =>
      call(postHoliday, "/api/v1/holidays", { ...as(), method: "POST", body });
    const patch = (id: string, body: unknown) =>
      call(patchHoliday, `/api/v1/holidays/${id}`, {
        ...as(),
        method: "PATCH",
        params: { id },
        body,
      });

    it("adds business-wide and branch holidays, once per date", async () => {
      const everywhere = await post({ date: "2027-01-26", name: "Republic Day" });
      expect(everywhere.status).toBe(201);
      expect(everywhere.json).toEqual({
        id: everywhere.json.id,
        branchId: null,
        date: "2027-01-26",
        name: "Republic Day",
        isFullDay: true,
        start: null,
        end: null,
      });

      const twice = await post({ date: "2027-01-26", name: "Again" });
      expect(twice.status).toBe(409);
      expect(twice.json.error).toMatchObject({
        message: "There's already a holiday on that date (for the same branches).",
      });

      const branch = await post({
        date: "2027-01-26",
        name: "Stock take",
        branchId: main,
        isFullDay: false,
        start: "15:00",
        end: "20:00",
      });
      expect(branch.status).toBe(201);
      expect(branch.json).toMatchObject({ branchId: main, start: "15:00", end: "20:00" });

      expect((await post({ date: "2027-01-27", name: "Eve", isFullDay: false })).status).toBe(422);
      expect(
        (await post({ date: "2027-01-27", name: "Theirs", branchId: umasBranch })).status,
      ).toBe(403);

      const list = await call(
        getHolidays,
        `/api/v1/holidays?from=2027-01-01&branchId=${main}`,
        as(),
      );
      expect(list.status).toBe(200);
      expect((list.json.data as { name: string }[]).map((h) => h.name).sort()).toEqual([
        "Republic Day",
        "Stock take",
      ]);
    });

    it("edits and removes a holiday", async () => {
      const created = await post({ date: "2027-03-14", name: "Holi" });
      const id = created.json.id as string;

      const part = await patch(id, { isFullDay: false, start: "13:00", end: "23:00" });
      expect(part.status).toBe(200);
      expect(part.json).toMatchObject({ name: "Holi", isFullDay: false, start: "13:00" });
      const full = await patch(id, { isFullDay: true, name: "Holi (closed)" });
      expect(full.json).toMatchObject({ name: "Holi (closed)", isFullDay: true, start: null });

      const elsewhere = await call(getHoliday, `/api/v1/holidays/${id}`, {
        ...as(uma, umas),
        params: { id },
      });
      expect(elsewhere.status).toBe(404);
      const outsider = await call(patchHoliday, `/api/v1/holidays/${id}`, {
        ...as(uma),
        method: "PATCH",
        params: { id },
        body: { name: "Mine" },
      });
      expect(outsider.status).toBe(403);

      const removed = await call(deleteHoliday, `/api/v1/holidays/${id}`, {
        ...as(),
        method: "DELETE",
        params: { id },
      });
      expect(removed.status).toBe(204);
      expect(
        (await call(getHoliday, `/api/v1/holidays/${id}`, { ...as(), params: { id } })).status,
      ).toBe(404);
    });
  });
});
