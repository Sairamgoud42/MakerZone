/**
 * Public API of the salon module: packages (Task 11.1), memberships (11.2);
 * commissions later.
 *
 * This entry is client-safe (schemas, types, helpers). Server code imports the
 * services from "@/modules/salon/server".
 *
 * Other modules, routes and components import from "@/modules/salon" only,
 * never from files inside this folder (enforced by eslint-plugin-boundaries).
 */
export {
  CUSTOMER_MEMBERSHIP_STATUS_LABELS,
  MEMBERSHIP_KINDS,
  customerMembershipsQuerySchema,
  describeMembership,
  describeRemaining,
  listMembershipsQuerySchema,
  membershipSchema,
  updateMembershipSchema,
  type CustomerMembership,
  type CustomerMembershipStatus,
  type ListMembershipsQuery,
  type Membership,
  type MembershipInput,
  type MembershipKind,
  type MembershipService,
  type MembershipUse,
  type UpdateMembershipInput,
} from "./memberships";
export {
  PACKAGE_MAX_SERVICES,
  PACKAGE_MIN_SERVICES,
  listPackagesQuerySchema,
  packageSchema,
  separatePrice,
  updatePackageSchema,
  type ListPackagesQuery,
  type Package,
  type PackageInput,
  type PackageItem,
  type UpdatePackageInput,
} from "./packages";
