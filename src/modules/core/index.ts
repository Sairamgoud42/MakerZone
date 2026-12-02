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
  STAFF_COLOURS,
  createStaffSchema,
  listStaffQuerySchema,
  staffInitials,
  updateStaffSchema,
  type CreateStaffInput,
  type ListStaffQuery,
  type UpdateStaffInput,
} from "./staff";
