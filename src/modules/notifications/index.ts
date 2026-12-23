/**
 * Public API of the notifications module: template rendering (client-safe).
 * Server code imports the services from "@/modules/notifications/server".
 */
export {
  renderEmail,
  renderInApp,
  renderMessage,
  renderText,
  type Branding,
  type RenderedEmail,
  type RenderedInApp,
  type RenderedMessage,
  type Template,
  type Variables,
} from "./templates";
export { markReadSchema, listInAppQuerySchema, type MarkReadInput } from "./validations";
