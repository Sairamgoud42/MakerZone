/**
 * Public API of the crm module: customer notes, tags and history (Task 8.1),
 * groups and follow-ups (11.5).
 *
 * This entry is client-safe (schemas, types, helpers). Server code imports the
 * services from "@/modules/crm/server".
 *
 * Other modules, routes and components import from "@/modules/crm" only,
 * never from files inside this folder (enforced by eslint-plugin-boundaries).
 */
export {
  NOTE_MAX_LENGTH,
  createNoteSchema,
  sortNotes,
  updateNoteSchema,
  type CreateNoteInput,
  type CustomerNote,
  type UpdateNoteInput,
} from "./notes";
export {
  TAGS_PER_CUSTOMER,
  TAG_MAX_LENGTH,
  normalizeTagName,
  renameTagSchema,
  setCustomerTagsSchema,
  sortTags,
  type RenameTagInput,
  type SetCustomerTagsInput,
  type Tag,
  type TagWithCount,
} from "./tags";
export {
  TIMELINE_PAGE_SIZE,
  timelineQuerySchema,
  type CustomerHistorySummary,
  type CustomerTimeline,
  type TimelineAppointment,
  type TimelineCursor,
  type TimelineCustomerAdded,
  type TimelineInvoice,
  type TimelineItem,
  type TimelineQuery,
} from "./history";
export {
  GROUP_CHANGE_MAX,
  GROUP_NAME_MAX_LENGTH,
  customerGroupSchema,
  groupMembersSchema,
  type CustomerGroup,
  type CustomerGroupInput,
  type CustomerGroupWithCount,
  type GroupMembersInput,
} from "./groups";
export {
  FOLLOW_UP_NOTE_MAX_LENGTH,
  FOLLOW_UP_PAGE_SIZE,
  FOLLOW_UP_STATUSES,
  createFollowUpSchema,
  listFollowUpsQuerySchema,
  updateFollowUpSchema,
  type CreateFollowUpInput,
  type FollowUp,
  type FollowUpAssignee,
  type FollowUpPage,
  type FollowUpStatus,
  type ListFollowUpsQuery,
  type UpdateFollowUpInput,
} from "./follow-ups";
