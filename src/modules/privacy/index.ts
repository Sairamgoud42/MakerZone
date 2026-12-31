/**
 * Public API of the privacy module (§8.N, §26.2): data exports (Task 12.6),
 * account deletion (Task 12.7), and the Terms, Privacy Policy and customers'
 * consent (Task 12.8). Client-safe. Server code imports the services
 * from "@/modules/privacy/server".
 */
export {
  CONSENT_PURPOSES,
  CONSENT_PURPOSE_LABEL,
  CONSENT_SOURCES,
  CONSENT_SOURCE_LABEL,
  MESSAGE_CHANNELS,
  consentChoicesSchema,
  consentTokenSchema,
  type ConsentChoices,
  type ConsentEvent,
  type ConsentPreferences,
  type ConsentPurpose,
  type ConsentSource,
  type CustomerConsentHistory,
  type MessageChannel,
  type SitePrivacyNotice,
} from "./consent";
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
export {
  LEGAL_DOCUMENTS,
  LEGAL_KINDS,
  LEGAL_VERSIONS,
  acceptLegalSchema,
  legalDate,
  type AcceptLegalInput,
  type LegalDocumentStatus,
  type LegalKind,
  type LegalStatus,
  type PlatformLegalDetails,
} from "./legal";
