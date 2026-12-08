/**
 * Public API of the crm module: customer notes, tags and history (Task 8.1);
 * follow-ups later (CR).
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
