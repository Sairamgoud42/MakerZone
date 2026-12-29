/**
 * Public API of the salon module: packages (Task 11.1), memberships (11.2)
 * and staff commissions (11.3).
 *
 * This entry is client-safe (schemas, types, helpers). Server code imports the
 * services from "@/modules/salon/server".
 *
 * Other modules, routes and components import from "@/modules/salon" only,
 * never from files inside this folder (enforced by eslint-plugin-boundaries).
 */
export {
  COMMISSION_LINES_SHOWN,
  COMMISSION_RATE_TYPES,
  COMMISSION_TARGETS,
  COMMISSION_TARGET_LABELS,
  byCommissionTarget,
  commissionQuerySchema,
  commissionRuleSchema,
  describeCommissionRate,
  describeCommissionTarget,
  updateCommissionRuleSchema,
  type CommissionLine,
  type CommissionQuery,
  type CommissionRateType,
  type CommissionReport,
  type CommissionReportRow,
  type CommissionRule,
  type CommissionRuleInput,
  type CommissionTarget,
  type UpdateCommissionRuleInput,
} from "./commissions";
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
