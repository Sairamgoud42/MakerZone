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
  readActiveContextCookies,
  switchActiveContext,
  writeActiveContextCookies,
  type WorkspaceContext,
} from "./services/workspaces";
