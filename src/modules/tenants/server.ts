/** Server-only API of the tenants module. Client code imports "@/modules/tenants". */
import "server-only";

export {
  checkSlugAvailability,
  provisionTenant,
  type ProvisionedTenant,
  type SlugAvailability,
} from "./services/provisioning";
export {
  acceptInvitation,
  createInvitation,
  listInvitations,
  previewInvitation,
  resendInvitation,
  revokeInvitation,
  type InvitationPreview,
  type InvitationSent,
  type InvitationSummary,
} from "./services/invitations";
export {
  listWorkspaces,
  loadWorkspaceContext,
  preferWorkspace,
  readActiveContextCookies,
  switchActiveContext,
  writeActiveContextCookies,
  type WorkspaceContext,
} from "./services/workspaces";
export {
  createBranch,
  getBranch,
  listBranches,
  updateBranch,
  type Branch,
} from "./services/branches";
export { listMembers, setMemberStatus, type Member } from "./services/members";
export {
  createRole,
  deleteRole,
  listRoles,
  updateMemberAccess,
  updateRole,
  type Role,
} from "./services/roles";
export { switchModule, type ModuleToggled } from "./services/modules";
export { getSubscriptionOverview, type SubscriptionOverview } from "./services/subscription";
export {
  downloadBrandingImage,
  emailLogoUrl,
  getAuthEmailBranding,
  getBranding,
  getEmailBranding,
  readPublicBrandingImage,
  removeBrandingFile,
  setBrandingFile,
  updateBrandingSettings,
  type Branding,
  type BrandingImage,
  type EmailBranding,
  type PublicBrandingImage,
} from "./services/branding";
export {
  getBusinessSettings,
  updateBusinessProfile,
  updateBusinessSettings,
  type BusinessSettings,
} from "./services/business-settings";
export {
  completeOnboardingStep,
  getOnboardingProgress,
  getTenantSetup,
  listInvitableRoles,
  listTrialPlans,
  setEnabledModules,
  updateBranding,
  updateInitialSettings,
  type InvitableRole,
  type TenantSetup,
  type TrialPlan,
} from "./services/onboarding";
export {
  findSiteByHostname,
  findSiteBySlug,
  getHostConfig,
  invalidateHostCache,
  resolveHost,
  type HostContext,
  type PublicSite,
} from "./services/hostname-resolver";
export {
  buildRequestContext,
  getActionContext,
  getRequestContext,
  loadAccessSnapshot,
  requireAccess,
  type RequestContext,
} from "./services/request-context";
export {
  addCustomDomain,
  adminListDomains,
  adminRemoveDomain,
  adminRequestDomainCheck,
  listCustomDomains,
  removeCustomDomain,
  requestDomainCheck,
  setPrimaryDomain,
} from "./services/domains";
export {
  checkDomainNow,
  checkDomainSoon,
  runDomainChecks,
  type DomainCheckDeps,
  type DomainCheckRun,
} from "./services/domain-checks";
