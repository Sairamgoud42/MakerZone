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
export {
  getTenant,
  listTenants,
  setTenantStatus,
  type TenantDetail,
  type TenantListItem,
  type TenantPage,
} from "./services/tenants";
