import type { Me } from "@tangow/contracts";
import { deviceContextUpdate, deviceTimezone } from "@tangow/core";
import { getActiveUiLocale } from "./i18n";
import { rpc } from "./rpc";

/** Sends the device's time zone and the UI language when the server holds something else. */
export function syncDeviceContext(stored: Pick<Me, "timezone" | "locale">): void {
  const update = deviceContextUpdate(stored, {
    timezone: deviceTimezone(),
    locale: getActiveUiLocale(),
  });
  if (update) void rpc.preferences.update(update).catch(() => undefined);
}
