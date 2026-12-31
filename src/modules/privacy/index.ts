/**
 * Public API of the privacy module (§8.N): data exports (Task 12.6) and
 * account deletion (Task 12.7). Client-safe. Server code imports the services
 * from "@/modules/privacy/server".
 */
export {
  ACCOUNT_DELETION_GRACE_DAYS,
  ACCOUNT_DELETION_STATUSES,
  ACCOUNT_DELETION_STATUS_LABEL,
  DELETION_EVENTS,
  DELETION_EVENT_LABEL,
  FINANCIAL_RECORDS_YEARS,
  adminCancelDeletionSchema,
  isDeletionOpen,
  requestAccountDeletionSchema,
  type AccountDeletion,
  type AccountDeletionState,
  type AccountDeletionStatus,
  type AdminAccountDeletion,
  type DeletionAuditEntry,
  type DeletionEvent,
  type RequestAccountDeletion,
} from "./deletion";
export {
  DATA_EXPORTS_PER_DAY,
  DATA_EXPORT_DAYS,
  DATA_EXPORT_STATUSES,
  DATA_EXPORT_STATUS_LABEL,
  dataExportFileName,
  dataExportPartHref,
  dataExportPartParamsSchema,
  isExportOpen,
  type DataExport,
  type DataExportPart,
  type DataExportStatus,
  type DataExportSummary,
} from "./exports";
