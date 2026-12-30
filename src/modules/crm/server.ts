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
export {
  changeGroupMembers,
  createCustomerGroup,
  deleteCustomerGroup,
  getCustomerGroup,
  listCustomerGroups,
  listGroupsOfCustomer,
  renameCustomerGroup,
} from "./services/groups";
export {
  createFollowUp,
  listFollowUpAssignees,
  listFollowUps,
  updateFollowUp,
} from "./services/follow-ups";
export {
  deleteCustomerContact,
  getCustomerCommunications,
  logCustomerContact,
} from "./services/communications";
export {
  getFeedbackRequest,
  getFeedbackSettings,
  listFeedback,
  setFeedbackSettings,
  submitFeedback,
  type FeedbackCaller,
} from "./services/feedback";
export {
  getCustomerReminderSettings,
  listUpcomingCustomerDates,
  runCustomerReminders,
  setCustomerReminderSettings,
} from "./services/reminders";
