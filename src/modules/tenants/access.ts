/**
 * The access guard (§14): every workspace action passes these checks, in order.
 *
 *   1. authenticated              → UNAUTHENTICATED   (getRequestContext)
 *   2. active member, business active → NOT_A_MEMBER
 *   3. subscription allows it     → SUBSCRIPTION_INACTIVE / SUBSCRIPTION_READ_ONLY
 *   4. module entitled (paid for) → MODULE_NOT_ENTITLED
 *   5. module enabled by tenant   → MODULE_DISABLED
 *   6. feature flag on            → FEATURE_DISABLED (404: as if it did not exist)
 *   7. permission held            → FORBIDDEN
 *   8. branch in scope            → FORBIDDEN
 *   9. quota (create actions)     → QUOTA_EXCEEDED (soft limits → warnings)
 *
 * Pure: checkAccess() works on a loaded AccessSnapshot, so it is cheap to call
 * several times per request and easy to test. The database (RLS, functions)
 * checks membership and permissions again on every query.
 */
import { AppError } from "@/lib/errors";
import { formatBytes } from "@/lib/format-bytes";
import {
  MODULE_KEYS,
  getModule,
  type FeatureKey,
  type ModuleKey,
  type PermissionAction,
  type PermissionKey,
  type UsageMetric,
} from "@/modules/registry";

export const SUBSCRIPTION_STATUSES = [
  "trialing",
  "active",
  "past_due",
  "grace",
  "read_only",
  "suspended",
  "expired",
  "closed",
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export interface Limit {
  soft: number | null;
  hard: number | null;
}

export interface AccessSnapshot {
  tenant: { id: string; slug: string; displayName: string; status: string };
  membership: {
    id: string;
    isOwner: boolean;
    allBranches: boolean;
    /** Active branches the member may work in. */
    branchIds: readonly string[];
    defaultBranchId: string | null;
  };
  permissions: ReadonlySet<string>;
  subscription: {
    status: SubscriptionStatus;
    planKey: string;
    trialEndsAt: string | null;
    currentPeriodEnd: string;
    graceEndsAt: string | null;
    readOnlyEndsAt: string | null;
    cancelAtPeriodEnd: boolean;
  } | null;
  /** Paid-for modules: plan features and limits per module. */
  entitlements: Readonly<
    Record<string, { features: Record<string, unknown>; limits: Record<string, Limit> }>
  >;
  enabledModules: ReadonlySet<string>;
  flags: Readonly<Record<string, boolean>>;
  usage: Readonly<Record<string, number>>;
}

export interface AccessRequirement {
  module: ModuleKey;
  permission: PermissionKey;
  /** A plan feature of the module, e.g. "appointments.recurring" (entitlement). */
  feature?: FeatureKey;
  /** A feature flag that must be on (release / kill switch). */
  flag?: string;
  /** The branch the action touches; must be in the member's scope. */
  branchId?: string | null;
  /** Create actions: the metric this adds to, checked against the hard limit. */
  quota?: { metric: string; add?: number };
  /** Billing pages stay usable while the subscription is suspended or expired. */
  allowInactiveSubscription?: boolean;
}

export interface QuotaWarning {
  metric: string;
  used: number;
  soft: number;
}

export interface AccessResult {
  /** Soft limits reached by this action (show a banner, do not block). */
  warnings: QuotaWarning[];
}

/** Where the plan is seen and changed. */
export const PLAN_PATH = "/settings/subscription";

/**
 * Metrics the business adds to on purpose, one at a time (members, branches,
 * modules): the page that adds them says when the plan is full, so they raise
 * no usage alerts. The same list as check_usage_alerts() in the database.
 */
export const UNALERTED_METRICS: ReadonlySet<string> = new Set([
  "users",
  "branches",
  "active_modules",
]);

/** A limit the business has reached: its soft limit (warning) or hard limit. */
export interface LimitAlert {
  metric: string;
  level: "warning" | "at_limit";
  used: number;
  soft: number | null;
  hard: number | null;
}

const READ_ACTIONS: ReadonlySet<PermissionAction> = new Set(["view", "export"]);

/**
 * The status that applies right now. Scheduled jobs move subscriptions along
 * (§16.2); until they run, dates that have passed already count.
 */
export function effectiveSubscriptionStatus(
  subscription: AccessSnapshot["subscription"],
  now: Date = new Date(),
): SubscriptionStatus | null {
  if (!subscription) return null;
  const passed = (at: string | null) => at !== null && new Date(at) <= now;
  switch (subscription.status) {
    case "trialing":
      return passed(subscription.trialEndsAt) ? "expired" : "trialing";
    case "active":
      return subscription.cancelAtPeriodEnd && passed(subscription.currentPeriodEnd)
        ? "expired"
        : "active";
    case "grace":
      return passed(subscription.graceEndsAt) ? "read_only" : "grace";
    case "read_only":
      return passed(subscription.readOnlyEndsAt) ? "suspended" : "read_only";
    default:
      return subscription.status;
  }
}

/** A usage metric's name and unit, from the module registry. */
export function usageMetric(key: string): UsageMetric | undefined {
  for (const moduleKey of MODULE_KEYS) {
    const found = getModule(moduleKey).usageMetrics.find((m) => m.key === key);
    if (found) return found;
  }
  return undefined;
}

/** A limit as people read it: "3 users", "1,000 customers", "1 GB of file storage". */
export function describeLimit(metric: string, limit: number): string {
  const info = usageMetric(metric);
  const name = (info?.name ?? metric.replaceAll("_", " ")).toLowerCase();
  if (info?.unit === "bytes") return `${formatBytes(limit)} of ${name}`;
  if (info?.unit === "inr") return `₹${limit.toLocaleString("en-IN")} of ${name}`;
  return `${limit.toLocaleString("en-IN")} ${name}`;
}

/** The strictest hard and soft limit for a metric across the tenant's entitlements. */
export function limitFor(snapshot: AccessSnapshot, metric: string): Limit {
  const lowest = (values: (number | null | undefined)[]) => {
    const set = values.filter((v): v is number => typeof v === "number");
    return set.length > 0 ? Math.min(...set) : null;
  };
  const limits = Object.values(snapshot.entitlements).map((e) => e.limits[metric]);
  return { soft: lowest(limits.map((l) => l?.soft)), hard: lowest(limits.map((l) => l?.hard)) };
}

/**
 * The limits the business has reached now, by the same rules as the hourly
 * usage alerts: the highest level per metric, limits of 0 (not in the plan)
 * and UNALERTED_METRICS left out. Hard limits first, then the fullest.
 */
export function limitAlerts(snapshot: AccessSnapshot): LimitAlert[] {
  const metrics = new Set(
    Object.values(snapshot.entitlements).flatMap((e) => Object.keys(e.limits)),
  );
  const alerts: LimitAlert[] = [];
  for (const metric of metrics) {
    const used = snapshot.usage[metric];
    if (UNALERTED_METRICS.has(metric) || used === undefined) continue;
    const { soft, hard } = limitFor(snapshot, metric);
    if (hard !== null && hard > 0 && used >= hard) {
      alerts.push({ metric, level: "at_limit", used, soft, hard });
    } else if (soft !== null && soft > 0 && used >= soft) {
      alerts.push({ metric, level: "warning", used, soft, hard });
    }
  }
  const share = (a: LimitAlert) => a.used / (a.hard ?? a.soft ?? 1);
  return alerts.sort(
    (a, b) =>
      Number(b.level === "at_limit") - Number(a.level === "at_limit") ||
      share(b) - share(a) ||
      a.metric.localeCompare(b.metric),
  );
}

function isTruthyFeature(value: unknown): boolean {
  return value !== undefined && value !== null && value !== false && value !== 0;
}

export function checkAccess(
  snapshot: AccessSnapshot,
  requirement: AccessRequirement,
  now: Date = new Date(),
): AccessResult {
  const { module, permission } = requirement;
  const action = permission.split(".").at(-1) as PermissionAction;
  const isWrite = !READ_ACTIONS.has(action);

  // 2. Membership is already confirmed by loading the snapshot; the business must be active.
  if (snapshot.tenant.status !== "active") {
    throw new AppError("NOT_A_MEMBER", { message: "This business is suspended." });
  }

  // 3. Subscription (§16.2 access table).
  const status = effectiveSubscriptionStatus(snapshot.subscription, now);
  if (!requirement.allowInactiveSubscription) {
    if (status === null || status === "suspended" || status === "expired" || status === "closed") {
      throw new AppError("SUBSCRIPTION_INACTIVE", { details: { status } });
    }
    if (status === "read_only" && isWrite) {
      throw new AppError("SUBSCRIPTION_READ_ONLY", { details: { status } });
    }
  }

  // 4–5. Core modules are always entitled and on; the rest need both.
  const definition = getModule(module);
  if (definition.kind !== "core" && definition.kind !== "platform") {
    if (!snapshot.entitlements[module]) {
      throw new AppError("MODULE_NOT_ENTITLED", { details: { module } });
    }
    if (!snapshot.enabledModules.has(module)) {
      throw new AppError("MODULE_DISABLED", { details: { module } });
    }
  }
  if (requirement.feature) {
    const features = snapshot.entitlements[module]?.features ?? {};
    if (!isTruthyFeature(features[requirement.feature])) {
      throw new AppError("MODULE_NOT_ENTITLED", {
        message: "Your plan does not include this feature.",
        details: { module, feature: requirement.feature },
      });
    }
  }

  // 6. Feature flag: unknown flags are off.
  if (requirement.flag && snapshot.flags[requirement.flag] !== true) {
    throw new AppError("FEATURE_DISABLED");
  }

  // 7. Permission.
  if (!snapshot.permissions.has(permission)) {
    throw new AppError("FORBIDDEN", { details: { permission } });
  }

  // 8. Branch scope.
  if (requirement.branchId && !snapshot.membership.branchIds.includes(requirement.branchId)) {
    throw new AppError("FORBIDDEN", {
      message: "You do not have access to this branch.",
      details: { branchId: requirement.branchId },
    });
  }

  // 9. Quota.
  const warnings: QuotaWarning[] = [];
  if (requirement.quota) {
    const { metric, add = 1 } = requirement.quota;
    const used = snapshot.usage[metric] ?? 0;
    const { soft, hard } = limitFor(snapshot, metric);
    if (hard !== null && used + add > hard) {
      // Members who can see the plan get a link to it; the others, who to ask.
      const canSeePlan = snapshot.permissions.has("business_admin.subscription.view");
      throw new AppError("QUOTA_EXCEEDED", {
        message: `Your plan allows ${describeLimit(metric, hard)}. ${
          canSeePlan ? "Upgrade to add more." : "Ask the business owner to upgrade the plan."
        }`,
        details: { metric, limit: hard, used, ...(canSeePlan ? { upgradeUrl: PLAN_PATH } : {}) },
      });
    }
    if (soft !== null && used + add >= soft) warnings.push({ metric, used: used + add, soft });
  }
  return { warnings };
}
