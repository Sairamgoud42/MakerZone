/** Server-only API of the customers module. Client code imports "@/modules/customers". */
import "server-only";

export {
  createCustomer,
  customerColumns,
  customerError,
  deleteCustomer,
  getCustomer,
  searchCustomers,
  updateCustomer,
  type Customer,
  type CustomerPage,
  type CustomerSummary,
} from "./services/customers";
