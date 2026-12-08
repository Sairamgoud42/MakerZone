import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { createAppointment } from "./appointments";

const client = (error: unknown) =>
  ({
    rpc: vi.fn().mockResolvedValue({ data: null, error }),
  }) as unknown as SupabaseClient<Database>;

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

const INPUT = {
  branchId: "b-1",
  customerId: "c-1",
  startAt: "2030-01-07T10:00:00+05:30",
  services: [{ serviceId: "s-1" }],
};

describe("createAppointment", () => {
  it("turns the plan's appointments per month into QUOTA_EXCEEDED", async () => {
    await rejectsWith(
      createAppointment(
        client({
          code: "MZ016",
          message: "your plan allows 500 appointments per month",
          details: '{"metric" : "appointments_per_month", "limit" : 500, "used" : 500}',
        }),
        "t-1",
        INPUT,
      ),
      (e) =>
        e.code === "QUOTA_EXCEEDED" &&
        e.message === "Your plan allows 500 appointments per month. Upgrade to add more." &&
        e.details?.metric === "appointments_per_month" &&
        e.details.limit === 500,
    );
  });

  it("still says so without the limit", async () => {
    await rejectsWith(
      createAppointment(client({ code: "MZ016", message: "limit" }), "t-1", INPUT),
      (e) =>
        e.code === "QUOTA_EXCEEDED" &&
        e.message === "Your plan's appointments for this month are used up. Upgrade to add more.",
    );
  });

  it("keeps a taken time as SLOT_UNAVAILABLE", async () => {
    await rejectsWith(
      createAppointment(
        client({ code: "MZ022", message: "service 1: Asha is not free then" }),
        "t-1",
        INPUT,
      ),
      (e) => e.code === "SLOT_UNAVAILABLE" && e.message === "Service 1: Asha is not free then.",
    );
  });
});
