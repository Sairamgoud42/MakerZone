/** Server-only API of the notifications module. */
import "server-only";

export {
  answerWhatsAppSubscription,
  handleDeliveryWebhook,
  receiveDeliveryWebhook,
  type DeliveryWebhookOutcome,
} from "./services/delivery-webhooks";
export { dispatchNotifications, type DispatchSummary } from "./services/dispatcher";
export {
  dispatchSoon,
  notificationService,
  type EnqueueInput,
} from "./services/notification-service";
export {
  getCustomerChannels,
  getNotificationSettings,
  listMyNotificationPreferences,
  setCustomerChannel,
  setMyNotificationPreference,
  setNotificationChannel,
  type ChannelSetting,
  type CustomerChannelChoice,
  type UserPreference,
} from "./services/preferences";
export {
  listInAppNotifications,
  markInAppRead,
  type InAppList,
  type InAppNotification,
} from "./services/in-app";
export {
  adminListNotificationTemplates,
  adminSaveNotificationTemplate,
  listNotificationTemplates,
  resetNotificationTemplate,
  saveNotificationTemplate,
  type CustomerTemplate,
  type PlatformTemplate,
  type TemplateText,
} from "./services/template-management";
