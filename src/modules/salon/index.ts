/**
 * Public API of the salon module: packages (Task 11.1); memberships and
 * commissions later.
 *
 * This entry is client-safe (schemas, types, helpers). Server code imports the
 * services from "@/modules/salon/server".
 *
 * Other modules, routes and components import from "@/modules/salon" only,
 * never from files inside this folder (enforced by eslint-plugin-boundaries).
 */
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
