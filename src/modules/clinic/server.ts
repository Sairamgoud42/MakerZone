/** Server-only API of the clinic module. Client code imports "@/modules/clinic". */
import "server-only";

export { listConsultationTypes, setConsultationType } from "./services/consultations";
export {
  deletePatient,
  findPatient,
  getPatient,
  getPatientVisits,
  registerPatient,
  searchPatients,
  updatePatient,
} from "./services/patients";
