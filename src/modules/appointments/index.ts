/**
 * Public API of the appointments module: Appointments, availability, slot engine and booking portal.
 *
 * This entry is client-safe (schemas, constants, helpers). Server code imports
 * the services from "@/modules/appointments/server".
 *
 * Other modules, routes and components import from "@/modules/appointments" only,
 * never from files inside this folder (enforced by eslint-plugin-boundaries).
 */
export {
  serviceStaffSchema,
  serviceTerms,
  staffServicesSchema,
  type ServiceStaffInput,
  type StaffServiceLink,
  type StaffServicesInput,
} from "./staff-services";
