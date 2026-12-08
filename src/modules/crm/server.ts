/** Server-only API of the crm module. Client code imports "@/modules/crm". */
import "server-only";

export {
  createCustomerNote,
  deleteCustomerNote,
  listCustomerNotes,
  updateCustomerNote,
} from "./services/notes";
export { deleteTag, listCustomerTags, listTags, renameTag, setCustomerTags } from "./services/tags";
export { getCustomerSummary, getCustomerTimeline } from "./services/history";
