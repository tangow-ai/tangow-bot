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

// Home reloads every few seconds; a value the server never keeps (an older API, a zone its
// time zone data does not know yet) is sent once per app session, not on every reload.
let lastSent: string | undefined;

/** Sends the device's time zone and the UI language when the server holds something else. */
export function syncDeviceContext(stored: Pick<Me, "timezone" | "locale">): void {
  const update = deviceContextUpdate(stored, {
    timezone: readTimezone(),
    locale: getActiveUiLocale(),
  });
  if (!update) return;
  const key = `${update.timezone ?? ""}|${update.locale}`;
  if (key === lastSent) return;
  lastSent = key;
  void rpc("preferences/update", update).catch(() => undefined);
}
