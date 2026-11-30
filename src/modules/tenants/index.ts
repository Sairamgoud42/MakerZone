/**
 * Public API of the tenants module: provisioning, onboarding, branches,
 * settings, branding, domains.
 *
 * This entry is client-safe (schemas, constants, types). Server code imports
 * the services from "@/modules/tenants/server".
 */
export {
  BUSINESS_TYPES,
  SLUG_STATUSES,
  provisionTenantSchema,
  slugSchema,
  type BusinessType,
  type ProvisionTenantInput,
  type SlugStatus,
} from "./validations";
