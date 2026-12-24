/** Server-only API of the saas module (Super Admin). */
import "server-only";

export {
  PLATFORM_ROLES,
  getAdminContext,
  getAdminPageState,
  loadPlatformAdmin,
  type AdminContext,
  type AdminPageState,
  type PlatformRole,
} from "./services/admin-context";
export { getAdminDashboard, type AdminDashboard } from "./services/dashboard";
export { checkReadiness, type Readiness } from "./services/health";
export {
  getRevenue,
  listPayments,
  type AdminPayment,
  type AdminPaymentPage,
  type AdminRevenue,
} from "./services/revenue";
export {
  getTenant,
  listTenants,
  setTenantStatus,
  type TenantDetail,
  type TenantListItem,
  type TenantPage,
} from "./services/tenants";
export {
  listModules,
  setModuleDependency,
  updateModule,
  type AdminModule,
} from "./services/modules";
export {
  listModulePrices,
  listPlans,
  savePlan,
  setModulePrice,
  setPlanFeature,
  setPlanLimit,
  setPlanModules,
  setPlanPrice,
  type AdminPlan,
  type ModulePriceList,
} from "./services/plans";
export {
  assignPlan,
  compSubscription,
  extendTrial,
  getSubscription,
  setAddon,
  type AdminSubscription,
} from "./services/subscriptions";
export {
  getMessagingCredits,
  grantMessagingCredits,
  type AdminMessagingCredits,
} from "./services/messaging-credits";
export {
  getEntitlements,
  listUsageAlerts,
  removeLimitOverride,
  setLimitOverride,
  type AdminEntitlements,
  type AdminLimit,
  type UsageAlert,
} from "./services/usage";
export {
  deleteFlag,
  explainFlag,
  listFlags,
  saveFlag,
  setFlagRule,
  type AdminFlag,
  type FlagExplanation,
} from "./services/flags";
export {
  addPlatformUser,
  listPlatformUsers,
  resetPlatformUserMfa,
  updatePlatformUser,
  type PlatformUser,
} from "./services/platform-users";
export {
  PLATFORM_NOTICE_TAG,
  getPlatformNotice,
  listSettings,
  setSetting,
  type PlatformNotice,
  type PlatformSetting,
} from "./services/settings";
export { listAuditLogs, type AuditEntry, type AuditPage } from "./services/audit";
