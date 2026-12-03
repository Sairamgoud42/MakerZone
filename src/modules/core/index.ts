/**
 * Public API of the core module: staff, services catalogue, tax, invoices,
 * payments, files.
 *
 * This entry is client-safe (schemas, constants, helpers). Server code imports
 * the services from "@/modules/core/server".
 *
 * Other modules, routes and components import from "@/modules/core" only,
 * never from files inside this folder (enforced by eslint-plugin-boundaries).
 */
export {
  categoryNameSchema,
  createServiceSchema,
  formatDuration,
  formatMoney,
  listServicesQuerySchema,
  priceAtBranch,
  serviceBranchSchema,
  serviceBranchesSchema,
  updateServiceSchema,
  type BranchException,
  type CategoryNameInput,
  type CreateServiceInput,
  type ListServicesQuery,
  type ServiceBranchInput,
  type UpdateServiceInput,
} from "./catalog";
export {
  GST_STATES,
  STANDARD_GST_RATES,
  TAX_RATE_KINDS,
  TAX_RATE_KIND_LABELS,
  TAX_ROUNDING,
  calculateTaxSchema,
  createTaxRateSchema,
  describeTaxRate,
  taxLineSchema,
  taxSettingsSchema,
  updateTaxRateSchema,
  type CalculateTaxInput,
  type CreateTaxRateInput,
  type TaxLineInput,
  type TaxRateKind,
  type TaxRounding,
  type TaxSettingsInput,
  type UpdateTaxRateInput,
} from "./tax";
export {
  billDiscountSchema,
  discountSettingsSchema,
  formatApprovalCode,
  issueApprovalSchema,
  percentSchema,
  type BillDiscountInput,
  type DiscountSettingsInput,
  type IssueApprovalInput,
} from "./discounts";
export {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_PAGE_SIZE,
  listPaymentsQuerySchema,
  paymentEntrySchema,
  paymentSummaryQuerySchema,
  recordPaymentsSchema,
  reversePaymentSchema,
  type ListPaymentsQuery,
  type PaymentEntryInput,
  type PaymentMethod,
  type PaymentSummaryQuery,
  type RecordPaymentsInput,
  type ReversePaymentInput,
} from "./payments";
export {
  INVOICE_PAGE_SIZE,
  INVOICE_STATUSES,
  INVOICE_STATUS_LABELS,
  cancelInvoiceSchema,
  createInvoiceSchema,
  invoiceLineSchema,
  listInvoicesQuerySchema,
  type CancelInvoiceInput,
  type CreateInvoiceInput,
  type InvoiceLineInput,
  type InvoiceStatus,
  type ListInvoicesQuery,
} from "./invoices";
export {
  addressLines,
  amountInWords,
  formatAmount,
  gstStateName,
  invoiceFileName,
  numberInWords,
  taxSummary,
  type TaxSummaryRow,
  type TaxableLine,
} from "./invoice-format";
export {
  DOCUMENT_TYPES,
  DOCUMENT_TYPE_LABELS,
  FY_PART_LENGTH,
  MAX_DOCUMENT_NUMBER,
  documentSeriesSchema,
  documentTypeSchema,
  formatDocumentNumber,
  fyPart,
  type DocumentSeriesInput,
  type DocumentType,
} from "./numbering";
export {
  STAFF_COLOURS,
  createStaffSchema,
  listStaffQuerySchema,
  staffInitials,
  updateStaffSchema,
  type CreateStaffInput,
  type ListStaffQuery,
  type UpdateStaffInput,
} from "./staff";
