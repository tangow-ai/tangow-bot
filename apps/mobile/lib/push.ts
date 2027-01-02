import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { rpc } from "./api";
import { t } from "./i18n";
import { explainedError } from "./server-error";

/**
 * Registers this device for push with the server. Returns silently when the user
 * declined notifications or when there is no EAS project id to mint a token against
 * (Expo Go), and throws otherwise: a token that cannot be minted or stored means the
 * device stops being paged, so the failure has to reach the caller instead of dying
 * in a bare catch.
 */
export async function registerPushToken() {
  const existing = await Notifications.getPermissionsAsync();
  const granted = existing.granted || (await Notifications.requestPermissionsAsync()).granted;
  if (!granted) return;
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) return;
  try {
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    if (token) await rpc("notifications/registerPush", { token });
  } catch {
    // Registration errors can include the device address.
    throw explainedError(t("Could not update notifications"));
  }
}
