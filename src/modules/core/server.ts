/** Server-only API of the core module. Client code imports "@/modules/core". */
import "server-only";

export { createStaff, getStaff, listStaff, updateStaff, type StaffMember } from "./services/staff";
export {
  createService,
  createServiceCategory,
  deleteService,
  deleteServiceCategory,
  getBusinessCurrency,
  getService,
  listServiceCategories,
  listServices,
  updateService,
  updateServiceCategory,
  type Service,
  type ServiceCategory,
} from "./services/catalog";
