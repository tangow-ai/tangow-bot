const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "in 14 hr.", "yesterday": a moment from now, in the reader's language. */
export function relativeTime(iso: string, locale: string, now = Date.now()): string {
  const diff = new Date(iso).getTime() - now;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
  if (Math.abs(diff) < MINUTE) return format.format(0, "second");
  if (Math.abs(diff) < HOUR) return format.format(Math.round(diff / MINUTE), "minute");
  if (Math.abs(diff) < DAY) return format.format(Math.round(diff / HOUR), "hour");
  return format.format(Math.round(diff / DAY), "day");
}
