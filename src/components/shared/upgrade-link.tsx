import Link from "next/link";

import { PLAN_PATH } from "@/modules/tenants";

const LINK = "font-medium underline underline-offset-4";

/**
 * The plan page, when a plan limit stopped an action and the member may see
 * the plan: the guard adds `details.upgradeUrl` to QUOTA_EXCEEDED only then.
 * Takes an ApiError or a Server Action error.
 */
export function upgradeUrlOf(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const { code, details } = error as { code?: unknown; details?: Record<string, unknown> };
  return code === "QUOTA_EXCEEDED" && details?.upgradeUrl === PLAN_PATH ? PLAN_PATH : null;
}

/** "See plans" after an error message, when a plan limit caused it (else nothing). */
export function UpgradeLink({ error }: { error: unknown }) {
  const href = upgradeUrlOf(error);
  return href ? (
    <Link href={href} className={LINK}>
      See plans
    </Link>
  ) : null;
}

/**
 * For "limit reached" notices: "Upgrade your plan" as a link for members who
 * can see the plan; who to ask, for the others.
 */
export function UpgradeYourPlan({ canSeePlan }: { canSeePlan: boolean }) {
  return canSeePlan ? (
    <Link href={PLAN_PATH} className={LINK}>
      Upgrade your plan
    </Link>
  ) : (
    <>Ask the business owner to upgrade the plan</>
  );
}
