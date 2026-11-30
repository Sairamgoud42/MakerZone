/** Server-only API of the tenants module. Client code imports "@/modules/tenants". */
import "server-only";

export {
  checkSlugAvailability,
  provisionTenant,
  type ProvisionedTenant,
  type SlugAvailability,
} from "./services/provisioning";
