import { AlertTriangle, Ban } from "lucide-react";
import Link from "next/link";

import { formatUsage } from "@/components/shared/usage-meter";
import { PLAN_PATH, describeLimit, usageMetric, type LimitAlert } from "@/modules/tenants";

/**
 * A limit reached, in words: "You've reached your plan's limit of 1,000
 * customers." or "You've used 850 of your plan's 1,000 customers."
 */
export function limitAlertText({ metric, level, used, soft, hard }: LimitAlert): string {
  const amount = formatUsage(used, usageMetric(metric)?.unit ?? "count");
  if (hard !== null && level === "at_limit") {
    return `You've reached your plan's limit of ${describeLimit(metric, hard)}.`;
  }
  if (hard !== null) return `You've used ${amount} of your plan's ${describeLimit(metric, hard)}.`;
  return `You've used ${amount}, past your plan's warning level of ${describeLimit(metric, soft ?? used)}.`;
}

/**
 * The workspace banner (§8.B): the fullest limit reached, how many more, and
 * the way to a bigger plan. Status, not alert: it shows on every page, and
 * the icon and words carry the level as well as the colour.
 */
export function UsageBannerView({
  alerts,
  canManage,
}: {
  alerts: readonly LimitAlert[];
  /** May change the plan (else: may only see it). */
  canManage: boolean;
}) {
  const [first, ...rest] = alerts;
  if (!first) return null;
  const atLimit = first.level === "at_limit";
  const Icon = atLimit ? Ban : AlertTriangle;
  return (
    <div
      role="status"
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm sm:px-8 ${
        atLimit
          ? "bg-destructive/10 text-destructive"
          : "bg-amber-500/10 text-amber-800 dark:text-amber-300"
      }`}
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      <span>
        {limitAlertText(first)}
        {rest.length > 0 &&
          ` ${rest.length} more ${rest.length === 1 ? "limit is" : "limits are"} close or reached.`}
      </span>
      <Link href={PLAN_PATH} className="font-medium underline underline-offset-4">
        {canManage ? "Upgrade your plan" : "See your plan"}
      </Link>
    </div>
  );
}
