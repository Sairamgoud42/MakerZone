/**
 * Public API of the reporting module: Dashboards, reports, exports and daily summary tables.
 *
 * Other modules, routes and components import from "@/modules/reporting" only,
 * never from files inside this folder (enforced by eslint-plugin-boundaries).
 * Server-only services are in "@/modules/reporting/server".
 */
export {
  DASHBOARD_MAX_DAYS,
  DASHBOARD_PERIODS,
  DASHBOARD_PERIOD_LABELS,
  addDays,
  change,
  comparedWith,
  dashboardQuerySchema,
  daysBetween,
  isDashboardPeriod,
  periodRange,
  todayIn,
  type DashboardDay,
  type DashboardPeriod,
  type DashboardQuery,
  type DashboardSummary,
} from "./dashboard";
