// GET /api/v1/platform/notice: the maintenance banner for apps ({ notice } or
// { notice: null }). Public, cached for a minute.
import { route } from "@/lib/http";
import { getPlatformNotice } from "@/modules/saas/server";

export const GET = route(async () => ({ notice: await getPlatformNotice() }), {
  name: "/api/v1/platform/notice",
  quiet: true,
});
