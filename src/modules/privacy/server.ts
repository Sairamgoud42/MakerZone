/** Server-only API of the privacy module. Client code imports "@/modules/privacy". */
import "server-only";

export {
  getConsentPreferences,
  getCustomerConsentHistory,
  getSitePrivacyNotice,
  recordBookingMarketingConsent,
  setConsentPreferences,
  type ConsentCaller,
} from "./services/consent";
export {
  adminCancelAccountDeletion,
  cancelAccountDeletion,
  getAccountDeletion,
  getAdminAccountDeletion,
  requestAccountDeletion,
} from "./services/deletion";
export {
  runAccountDeletions,
  type AccountDeletionRun,
  type DeletionJobDeps,
} from "./services/deletion-job";
export { dataExportPartLink, listDataExports, requestDataExport } from "./services/exports";
export { acceptLegalDocuments, getLegalStatus, getPlatformLegalDetails } from "./services/legal";
export {
  runDataExports,
  startDataExportSoon,
  type DataExportRun,
  type ExportJobDeps,
} from "./services/export-job";
