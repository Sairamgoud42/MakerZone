/**
 * Public API of the tenants module: provisioning, invitations, onboarding,
 * branches, settings, branding, domains.
 *
 * This entry is client-safe (schemas, constants, types). Server code imports
 * the services from "@/modules/tenants/server".
 */
export {
  BUSINESS_TYPES,
  BUSINESS_TYPE_LABELS,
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
export {
  MEMBER_STATUSES,
  listMembersQuerySchema,
  memberAccessSchema,
  memberStatusSchema,
  type MemberAccessInput,
  type MemberStatus,
  type MemberStatusInput,
} from "./members";
export { groupPermissions, resourceLabel, type PermissionGroup } from "./roles";
export {
  MODULE_BLURBS,
  listNames,
  moduleStatuses,
  moduleToggleSchema,
  toggleModules,
  type ModuleState,
  type ModuleStatus,
  type ModuleToggleInput,
  type ToggleResult,
} from "./modules";
export {
  ADDRESS_FIELDS,
  DATE_FORMATS,
  LOCALES,
  addressSchema,
  businessProfileSchema,
  businessSettingsSchema,
  type AddressField,
  type BusinessProfileInput,
  type BusinessSettingsInput,
} from "./business-settings";
export {
  BRANDING_BUCKET,
  BRANDING_FILE_KINDS,
  BRANDING_FILE_RULES,
  attachBrandingFileSchema,
  brandingFileKindSchema,
  brandingFilePath,
  brandingFileProblem,
  brandingSettingsSchema,
  type AttachBrandingFileInput,
  type BrandingFileKind,
  type BrandingSettingsInput,
} from "./branding";
export {
  ONBOARDING_STEPS,
  SETUP_TEMPLATES,
  SLOT_INTERVALS,
  STEP_STATUSES,
  TAX_MODES,
  THEMES,
  WIZARD_STEPS,
  brandingSchema,
  completeStepSchema,
  initialSettingsSchema,
  moduleSelectionSchema,
  nextWizardStep,
  onboardingChecklist,
  parseOnboardingSteps,
  selectableModules,
  stepAfter,
  suggestedModules,
  withRequiredModules,
  wizardStepBySlug,
  type BookingRules,
  type BrandingInput,
  type ChecklistItem,
  type InitialSettingsInput,
  type ModuleSelectionInput,
  type OnboardingProgress,
  type OnboardingStep,
  type OnboardingStepKey,
  type StepStatus,
  type WizardStep,
  type WizardStepSlug,
} from "./onboarding";
