/**
 * Public API of the notifications module (client-safe): template rendering,
 * channels, the texts a business may change and the request schemas.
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
export {
  customerChannelInputSchema,
  listInAppQuerySchema,
  markReadSchema,
  notificationChannelInputSchema,
  notificationPreferenceInputSchema,
  notificationTemplateInputSchema,
  platformTemplateInputSchema,
  templateKeySchema,
  templateLocaleQuerySchema,
  type CustomerChannelInput,
  type MarkReadInput,
  type NotificationChannelInput,
  type NotificationPreferenceInput,
  type NotificationTemplateInput,
  type PlatformTemplateInput,
} from "./validations";
export {
  CHANNEL_LABELS,
  CUSTOMER_CHANNEL_DEFAULTS,
  CUSTOMER_CHANNELS,
  NOTIFICATION_CHANNELS,
  USER_NOTIFICATION_EVENTS,
  type CustomerChannel,
  type NotificationChannel,
  type UserNotificationEventKey,
} from "./channels";
export {
  CUSTOMER_TEMPLATES,
  SAMPLE_VARIABLES,
  previewVariables,
  unknownVariables,
} from "./catalogue";
