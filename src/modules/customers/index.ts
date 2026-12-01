/**
 * Public API of the customers module: shared customer records (part of the
 * core registry module).
 *
 * This entry is client-safe (schemas, constants, helpers). Server code imports
 * the services from "@/modules/customers/server".
 *
 * Other modules, routes and components import from "@/modules/customers" only,
 * never from files inside this folder (enforced by eslint-plugin-boundaries).
 */
export {
  CUSTOMER_PAGE_SIZE,
  CUSTOMER_SOURCES,
  DEFAULT_CALLING_CODE,
  GENDERS,
  GENDER_LABELS,
  createCustomerSchema,
  formatPhone,
  listCustomersQuerySchema,
  normalisePhone,
  updateCustomerSchema,
  type CreateCustomerInput,
  type CustomerSource,
  type Gender,
  type ListCustomersQuery,
  type UpdateCustomerInput,
} from "./validations";
