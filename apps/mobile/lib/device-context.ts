import type { Me } from "@tangow/contracts";
import { deviceContextUpdate, deviceTimezone } from "@tangow/core";
import { getCalendars } from "expo-localization";
import { rpc } from "./api";
import { getActiveUiLocale } from "./i18n";

function readTimezone(): string | undefined {
  try {
    return getCalendars()[0]?.timeZone ?? deviceTimezone();
  } catch {
    return deviceTimezone();
  }
}

/** Sends the device's time zone and the UI language when the server holds something else. */
export function syncDeviceContext(stored: Pick<Me, "timezone" | "locale">): void {
  const update = deviceContextUpdate(stored, {
    timezone: readTimezone(),
    locale: getActiveUiLocale(),
  });
  if (update) void rpc("preferences/update", update).catch(() => undefined);
}
