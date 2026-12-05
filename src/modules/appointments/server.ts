/** Server-only API of the appointments module. Client code imports "@/modules/appointments". */
import "server-only";

export {
  listServiceStaff,
  listStaffServices,
  setServiceStaff,
  setStaffServices,
} from "./services/staff-services";
