/** Server-only API of the customers module. Client code imports "@/modules/customers". */
import "server-only";

export {
  createCustomer,
  deleteCustomer,
  getCustomer,
  searchCustomers,
  updateCustomer,
  type Customer,
  type CustomerPage,
  type CustomerSummary,
} from "./services/customers";
