/**
 * What a client sends so the server holds the device's time zone and the app's UI language, or
 * null when it already has both. Neither is asked of the person: both come from the device.
 */
export function deviceContextUpdate(
  stored: { timezone: string | null; locale: string | null },
  device: { timezone: string | undefined; locale: string },
): { timezone?: string; locale: string } | null {
  const timezoneKnown = !device.timezone || device.timezone === stored.timezone;
  if (timezoneKnown && device.locale === stored.locale) return null;
  return { timezone: device.timezone, locale: device.locale };
}

/** The device's IANA time zone, when the runtime reports one. */
export function deviceTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}
