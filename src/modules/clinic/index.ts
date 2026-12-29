/**
 * Public API of the clinic module (Task 11.4): consultation types, patients
 * and their visits. Administrative data only, nothing medical.
 *
 * This entry is client-safe (schemas, types, helpers). Server code imports the
 * services from "@/modules/clinic/server".
 *
 * Other modules, routes and components import from "@/modules/clinic" only,
 * never from files inside this folder (enforced by eslint-plugin-boundaries).
 */
export {
  CONSULTATION_KINDS,
  CONSULTATION_KIND_LABELS,
  consultationTypeSchema,
  type ConsultationKind,
  type ConsultationType,
  type ConsultationTypeInput,
} from "./consultations";
export {
  BLOOD_GROUPS,
  PATIENT_PAGE_SIZE,
  describeAge,
  listPatientsQuerySchema,
  registerPatientSchema,
  updatePatientSchema,
  visitsQuerySchema,
  type BloodGroup,
  type ListPatientsQuery,
  type Patient,
  type PatientPage,
  type PatientSummary,
  type RegisterPatientInput,
  type UpdatePatientInput,
  type Visit,
  type VisitBill,
  type VisitHistory,
  type VisitService,
  type VisitsQuery,
} from "./patients";
