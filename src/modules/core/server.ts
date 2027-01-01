/** Server-only API of the core module. Client code imports "@/modules/core". */
import "server-only";

export { createStaff, getStaff, listStaff, updateStaff, type StaffMember } from "./services/staff";
export {
  createService,
  createServiceCategory,
  deleteService,
  deleteServiceCategory,
  getBusinessCurrency,
  getService,
  listServiceCategories,
  listServices,
  updateService,
  updateServiceCategory,
  type Service,
  type ServiceCategory,
} from "./services/catalog";
export {
  createProduct,
  createProductCategory,
  createProductVariant,
  deleteProduct,
  deleteProductCategory,
  deleteProductVariant,
  getProduct,
  getProductVariant,
  listProductCategories,
  listProductVariants,
  listProducts,
  updateProduct,
  updateProductCategory,
  updateProductVariant,
  type Product,
  type ProductCategory,
  type ProductVariant,
  type ProductVariantWithProduct,
} from "./services/products";
export {
  getDiscountSettings,
  issueDiscountApproval,
  updateDiscountSettings,
  type DiscountApproval,
  type DiscountSettings,
} from "./services/discounts";
export {
  getBusinessToday,
  getPayment,
  getPaymentSummary,
  listInvoicePayments,
  listPayments,
  recordPayments,
  reversePayment,
  type Payment,
  type PaymentPage,
  type PaymentSummary,
  type PaymentsRecorded,
} from "./services/payments";
export {
  cancelInvoice,
  createInvoice,
  getInvoice,
  invoiceError,
  listInvoices,
  type Invoice,
  type InvoiceLine,
  type InvoicePage,
  type InvoiceParty,
  type InvoiceSeller,
  type InvoiceSummary,
} from "./services/invoices";
export { renderInvoicePdf, type InvoicePdf } from "./services/invoice-pdf";
export { createBill, type BillCreated } from "./services/billing";
export {
  cancelImportJob,
  checkImportFile,
  getImportJob,
  importProblemsFile,
  importTemplateFile,
  listImportJobs,
  runImportJob,
  type DownloadFile,
  type ImportJob,
  type ImportJobSummary,
  type ImportStatus,
} from "./services/imports";
export { exportRecords } from "./services/exports";
export {
  getFile,
  getFileLink,
  listFiles,
  prepareUpload,
  registerUpload,
  removeFile,
  type FileLink,
  type StoredFile,
  type UploadTicket,
} from "./services/files";
export {
  listDocumentNumbering,
  setDocumentSeries,
  type BranchNumbering,
} from "./services/numbering";
export {
  calculateTax,
  createTaxRate,
  getTaxSettings,
  listTaxRates,
  updateTaxRate,
  updateTaxSettings,
  type TaxLineResult,
  type TaxRate,
  type TaxResult,
  type TaxSettings,
} from "./services/tax";
export {
  connectPaymentAccount,
  disconnectPaymentAccount,
  getPaymentAccount,
  hasPaymentAccount,
} from "./services/payment-account";
