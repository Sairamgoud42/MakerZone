import type { BranchException } from "@/modules/core";

/** What the calendar is given by its page (all plain data). */
export interface CalendarBranch {
  id: string;
  name: string;
  /** Its clock: the calendar shows this time zone's wall-clock times. */
  timeZone: string;
  /** Start times snap to this many minutes (its booking rules). */
  step: number;
  hours: { staffId: string; weekday: number; start: string; end: string }[];
}

export interface CalendarStaff {
  id: string;
  name: string;
  colour: string | null;
  branchIds: string[];
  /** Active and takes bookings: gets a column. */
  bookable: boolean;
}

export interface CalendarService {
  id: string;
  name: string;
  durationMin: number;
  price: number;
  branches: BranchException[];
}

export interface CalendarCan {
  create: boolean;
  update: boolean;
  searchCustomers: boolean;
  addCustomers: boolean;
  /** Bill an appointment (appointments.appointment.update and core.invoice.create). */
  bill: boolean;
  viewInvoices: boolean;
  /** Use the customer's membership sessions when billing (Salon module, core.customer.view). */
  useMemberships?: boolean;
  /** Refund a deposit in full when cancelling (core.refund.create). */
  refund?: boolean;
}
