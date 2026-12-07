/**
 * Public API of the appointments module: Appointments, availability, slot engine and booking portal.
 *
 * This entry is client-safe (schemas, constants, helpers). Server code imports
 * the services from "@/modules/appointments/server".
 *
 * Other modules, routes and components import from "@/modules/appointments" only,
 * never from files inside this folder (enforced by eslint-plugin-boundaries).
 */
export {
  serviceStaffSchema,
  serviceTerms,
  staffServicesSchema,
  type ServiceStaffInput,
  type StaffServiceLink,
  type StaffServicesInput,
} from "./staff-services";
export {
  WEEKDAY_NUMBER,
  isoDate,
  oneOffBreakSchema,
  scheduleSchema,
  shiftsFromBranchHours,
  shortTime,
  sortByWeek,
  timeOfDay,
  todayIn,
  weekdayOf,
  type OneOffBreak,
  type OneOffBreakInput,
  type RecurringBreak,
  type Schedule,
  type ScheduleInput,
  type Shift,
} from "./schedule";
export {
  LEAVE_STATUSES,
  LEAVE_STATUS_LABEL,
  LEAVE_TYPES,
  LEAVE_TYPE_LABEL,
  canDecideLeave,
  describeLeave,
  leaveDayCount,
  leaveRequestSchema,
  leaveStatusSchema,
  listLeaveQuerySchema,
  type LeaveRequestInput,
  type LeaveStatus,
  type LeaveStatusInput,
  type LeaveType,
  type ListLeaveQuery,
  type StaffLeave,
} from "./leave";
export {
  describeHolidayHours,
  holidaySchema,
  listHolidaysQuerySchema,
  updateHolidaySchema,
  type Holiday,
  type HolidayInput,
  type ListHolidaysQuery,
  type UpdateHolidayInput,
} from "./holidays";
export {
  RESOURCE_TYPES,
  RESOURCE_TYPE_LABEL,
  listResourcesQuerySchema,
  resourceSchema,
  resourcesForBooking,
  updateResourceSchema,
  type ListResourcesQuery,
  type Resource,
  type ResourceInput,
  type ResourceType,
  type UpdateResourceInput,
} from "./resources";
export {
  BOOKING_POLICY_DEFAULTS,
  SLOT_INTERVALS,
  bookingPolicySchema,
  bookingPolicyScopeSchema,
  describeBookingPolicy,
  effectiveBookingPolicy,
  formatMinutes,
  type BookingPolicy,
  type BookingPolicyInput,
  type BookingPolicyRules,
} from "./booking-policies";
export { groupSlotsByTime, slotTime, slotsQuerySchema, type Slot, type SlotsQuery } from "./slots";
export {
  APPOINTMENT_SOURCES,
  APPOINTMENT_STATUSES,
  APPOINTMENT_STATUS_LABEL,
  MAX_APPOINTMENT_RANGE_DAYS,
  MAX_APPOINTMENT_SERVICES,
  appointmentMinutes,
  appointmentTotal,
  createAppointmentSchema,
  listAppointmentsQuerySchema,
  rescheduleAppointmentSchema,
  type Appointment,
  type AppointmentLine,
  type AppointmentSource,
  type AppointmentStatus,
  type CreateAppointmentInput,
  type ListAppointmentsQuery,
  type RescheduleAppointmentInput,
} from "./appointments";
export {
  addDays,
  dayLabel,
  dayOfWeek,
  fromLocal,
  labelMinutes,
  layoutLanes,
  mergeSpans,
  minutesLabel,
  previewMove,
  snapMinutes,
  spanOnDay,
  startOfWeek,
  toLocal,
  weekDates,
  zoneOffsetMinutes,
  type LocalTime,
  type Span,
} from "./calendar";
