// /api/v1/holidays (FR-APT-06): days the business, or one branch, is closed.
//   GET   ?from=&to=&branchId=  by date; with branchId, that branch's and the
//         business-wide ones (appointments.booking_policy.view)
//   POST  { date, name, branchId?, isFullDay?, start?, end? }; no branchId:
//         every branch. Part day: closed from start to end.
//         (appointments.booking_policy.manage in the branch, all branches for
//         a business-wide day); 201 with the holiday. Same date twice: 409.
import { parseJson, parseQuery, route } from "@/lib/http";
import { holidaySchema, listHolidaysQuerySchema } from "@/modules/appointments";
import { createHoliday, listHolidays } from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "appointments", permission: "appointments.booking_policy.view" });
    const query = parseQuery(request, listHolidaysQuerySchema);
    return { data: await listHolidays(ctx.client, ctx.tenant.id, query) };
  },
  { name: "/api/v1/holidays" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, holidaySchema);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
      branchId: input.branchId,
    });
    return Response.json(await createHoliday(ctx.client, ctx.tenant.id, input), { status: 201 });
  },
  { name: "/api/v1/holidays" },
);
