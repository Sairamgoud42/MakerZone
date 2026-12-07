import { describe, expect, it } from "vitest";

import {
  canDecideLeave,
  describeLeave,
  leaveDayCount,
  leaveRequestSchema,
  leaveStatusSchema,
  listLeaveQuerySchema,
} from "./leave";

const MAIN = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const NORTH = "6fa459ea-ee8a-4ca4-894e-db77e160355e";

const messages = (result: { error?: { issues: { message: string; path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`) ?? [];

describe("leaveRequestSchema", () => {
  it("parses whole days, blanks left out", () => {
    expect(
      leaveRequestSchema.parse({
        startDate: "2026-12-24",
        endDate: "2026-12-26",
        startTime: "",
        endTime: " ",
        leaveType: "casual",
        note: " Family ",
      }),
    ).toEqual({
      startDate: "2026-12-24",
      endDate: "2026-12-26",
      leaveType: "casual",
      note: "Family",
    });
  });

  it("parses part of a day", () => {
    expect(
      leaveRequestSchema.parse({
        startDate: "2026-12-24",
        startTime: "14:00",
        endTime: "18:00",
        leaveType: "sick",
      }),
    ).toEqual({ startDate: "2026-12-24", startTime: "14:00", endTime: "18:00", leaveType: "sick" });
  });

  it("refuses leave that ends before it starts", () => {
    expect(
      messages(
        leaveRequestSchema.safeParse({
          startDate: "2026-12-24",
          endDate: "2026-12-23",
          leaveType: "casual",
        }),
      ),
    ).toEqual(["endDate: End on or after the first day."]);
    expect(
      messages(
        leaveRequestSchema.safeParse({
          startDate: "2026-12-24",
          startTime: "14:00",
          endTime: "09:00",
          leaveType: "casual",
        }),
      ),
    ).toEqual(["endTime: End after it starts."]);
  });

  it("refuses an unknown type, unknown keys and a long note", () => {
    expect(
      messages(leaveRequestSchema.safeParse({ startDate: "2026-12-24", leaveType: "holiday" })),
    ).toEqual(["leaveType: Choose a leave type."]);
    expect(
      leaveRequestSchema.safeParse({ startDate: "2026-12-24", leaveType: "casual", status: "x" })
        .success,
    ).toBe(false);
    expect(
      leaveRequestSchema.safeParse({
        startDate: "2026-12-24",
        leaveType: "casual",
        note: "x".repeat(501),
      }).success,
    ).toBe(false);
  });
});

describe("leaveStatusSchema and listLeaveQuerySchema", () => {
  it("takes a decision or cancelling, and lists of statuses", () => {
    expect(leaveStatusSchema.parse({ status: "approved", note: "" })).toEqual({
      status: "approved",
    });
    expect(leaveStatusSchema.safeParse({ status: "requested" }).success).toBe(false);
    expect(
      listLeaveQuerySchema.parse({ status: "requested,approved", from: "2026-12-01" }),
    ).toEqual({ status: ["requested", "approved"], from: "2026-12-01" });
    expect(listLeaveQuerySchema.safeParse({ status: "pending" }).success).toBe(false);
    expect(listLeaveQuerySchema.parse({})).toEqual({});
  });
});

describe("describeLeave", () => {
  const leave = (startAt: string, endAt: string) => ({ startAt, endAt });

  it("describes whole days (the end is the next midnight)", () => {
    expect(describeLeave(leave("2026-12-24T00:00:00", "2026-12-25T00:00:00"))).toBe("24 Dec 2026");
    expect(describeLeave(leave("2026-12-24T00:00:00", "2026-12-27T00:00:00"))).toBe(
      "24 Dec – 26 Dec 2026",
    );
    expect(describeLeave(leave("2026-12-30T00:00:00", "2027-01-03T00:00:00"))).toBe(
      "30 Dec 2026 – 2 Jan 2027",
    );
  });

  it("describes part of a day and partial ends", () => {
    expect(describeLeave(leave("2026-12-24T14:00:00", "2026-12-24T18:00:00"))).toBe(
      "24 Dec 2026, 14:00–18:00",
    );
    expect(describeLeave(leave("2026-12-24T14:00:00", "2026-12-26T12:00:00"))).toBe(
      "24 Dec 2026 14:00 – 26 Dec 2026 12:00",
    );
    expect(describeLeave(leave("2026-12-24T14:00:00", "2026-12-27T00:00:00"))).toBe(
      "24 Dec 2026 14:00 – 26 Dec 2026",
    );
  });

  it("counts the days it touches", () => {
    expect(leaveDayCount(leave("2026-12-24T00:00:00", "2026-12-25T00:00:00"))).toBe(1);
    expect(leaveDayCount(leave("2026-12-24T00:00:00", "2026-12-27T00:00:00"))).toBe(3);
    expect(leaveDayCount(leave("2026-12-24T14:00:00", "2026-12-24T18:00:00"))).toBe(1);
    expect(leaveDayCount(leave("2026-12-24T14:00:00", "2026-12-26T12:00:00"))).toBe(3);
  });
});

describe("canDecideLeave", () => {
  const viewer = (allBranches: boolean, branchIds: string[], approve = true) => ({
    permissions: new Set(approve ? ["core.staff_leave.approve"] : []),
    membership: { id: "me", allBranches, branchIds },
  });
  const staff = (branchIds: string[], tenantUserId: string | null = null) => ({
    branchIds,
    tenantUserId,
  });

  it("needs the permission", () => {
    expect(canDecideLeave(viewer(true, [], false), staff([MAIN]))).toBe(false);
  });

  it("lets all-branch approvers decide anyone's, their own too", () => {
    expect(canDecideLeave(viewer(true, []), staff([MAIN, NORTH]))).toBe(true);
    expect(canDecideLeave(viewer(true, []), staff([MAIN], "me"))).toBe(true);
  });

  it("limits branch managers to their branches' staff, not themselves", () => {
    expect(canDecideLeave(viewer(false, [MAIN]), staff([MAIN]))).toBe(true);
    expect(canDecideLeave(viewer(false, [MAIN]), staff([MAIN, NORTH]))).toBe(false);
    expect(canDecideLeave(viewer(false, [MAIN]), staff([MAIN], "me"))).toBe(false);
  });
});
