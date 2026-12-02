/** Server-only API of the core module. Client code imports "@/modules/core". */
import "server-only";

export { createStaff, getStaff, listStaff, updateStaff, type StaffMember } from "./services/staff";
