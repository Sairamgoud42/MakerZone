/**
 * Public API of the tenants module: provisioning, invitations, onboarding,
 * branches, settings, branding, domains.
 *
 * This entry is client-safe (schemas, constants, types). Server code imports
 * the services from "@/modules/tenants/server".
 */
export {
  BUSINESS_TYPES,
  INVITATION_STATUSES,
  SLUG_STATUSES,
  createInvitationSchema,
  invitationTokenSchema,
  provisionTenantSchema,
  slugSchema,
  type BusinessType,
  type CreateInvitationInput,
  type InvitationStatus,
  type ProvisionTenantInput,
  type SlugStatus,
} from "./validations";
export {
  resolveActiveContext,
  switchContextSchema,
  type ActiveContext,
  type SwitchContextInput,
  type Workspace,
  type WorkspaceBranch,
} from "./active-context";
export {
  WEEKDAYS,
  createBranchSchema,
  listBranchesQuerySchema,
  updateBranchSchema,
  workingHoursSchema,
  type CreateBranchInput,
  type UpdateBranchInput,
  type Weekday,
  type WorkingHours,
} from "./branch-validations";
export {
  SUBSCRIPTION_STATUSES,
  checkAccess,
  effectiveSubscriptionStatus,
  limitFor,
  type AccessRequirement,
  type AccessResult,
  type AccessSnapshot,
  type Limit,
  type QuotaWarning,
  type SubscriptionStatus,
} from "./access";
export { buildNavigation, type NavLink, type NavSection } from "./navigation";
