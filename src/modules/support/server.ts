/** Server-only API of the support module. Client code imports "@/modules/support". */
import "server-only";

export {
  closeTicket,
  createTicket,
  getTicket,
  listTickets,
  rateTicket,
  replyToTicket,
} from "./services/tickets";
export {
  adminGetTicket,
  adminListTickets,
  adminReplyToTicket,
  adminUpdateTicket,
  listSupportAgents,
} from "./services/admin-tickets";
export {
  addAttachment,
  adminAddAttachment,
  adminAttachmentLink,
  adminPrepareAttachment,
  attachmentLink,
  prepareAttachment,
} from "./services/attachments";
export {
  HELP_CENTRE_TAG,
  getHelpArticle,
  listHelpArticles,
  listHelpCategories,
  listHelpFaqs,
} from "./services/help";
export {
  adminDeleteFaq,
  adminDeleteHelpArticle,
  adminDeleteHelpCategory,
  adminGetHelpArticle,
  adminListHelp,
  adminSaveFaq,
  adminSaveHelpArticle,
  adminSaveHelpCategory,
} from "./services/admin-help";
