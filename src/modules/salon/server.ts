/** Server-only API of the salon module. Client code imports "@/modules/salon". */
import "server-only";

export {
  createPackage,
  deletePackage,
  getPackage,
  listPackages,
  updatePackage,
} from "./services/packages";
