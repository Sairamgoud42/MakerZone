/** Server-only API of the notifications module. */
import "server-only";

export { dispatchNotifications, type DispatchSummary } from "./services/dispatcher";
export {
  dispatchSoon,
  notificationService,
  type EnqueueInput,
} from "./services/notification-service";
export {
  listInAppNotifications,
  markInAppRead,
  type InAppList,
  type InAppNotification,
} from "./services/in-app";
