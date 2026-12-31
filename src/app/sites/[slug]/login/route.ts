// GET <business host>/login (Task 12.5): the business's team signs in on the
// app host, on our sign-in page in the business's branding. Sessions live on
// the app host, so signing in here would not reach the workspace.
import { publicEnv } from "@/lib/env/public";
import { teamSignInPath } from "@/modules/tenants";

export async function GET(_request: Request, context: RouteContext<"/sites/[slug]/login">) {
  const { slug } = await context.params;
  return Response.redirect(`${publicEnv.NEXT_PUBLIC_APP_URL}${teamSignInPath(slug)}`, 307);
}
