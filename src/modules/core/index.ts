/**
 * Public API of the core module: staff, services catalogue, tax, invoices,
 * payments, files.
 *
 * This entry is client-safe (schemas, constants, helpers). Server code imports
 * the services from "@/modules/core/server".
 *
 * Other modules, routes and components import from "@/modules/core" only,
 * never from files inside this folder (enforced by eslint-plugin-boundaries).
 */
export {
  categoryNameSchema,
  createServiceSchema,
  formatDuration,
  formatMoney,
  listServicesQuerySchema,
  priceAtBranch,
  serviceBranchSchema,
  serviceBranchesSchema,
  updateServiceSchema,
  type BranchException,
  type CategoryNameInput,
  type CreateServiceInput,
  type ListServicesQuery,
  type ServiceBranchInput,
  type UpdateServiceInput,
} from "./catalog";
export {
  STAFF_COLOURS,
  createStaffSchema,
  listStaffQuerySchema,
  staffInitials,
  updateStaffSchema,
  type CreateStaffInput,
  type ListStaffQuery,
  type UpdateStaffInput,
} from "./staff";
