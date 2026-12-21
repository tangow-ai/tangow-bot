/**
 * How a chat's row reads in a list: bold in ink when something new waits, plain when
 * read, quiet when its notifications are silenced, even with something unread.
 */
export type ChatRowTone = "new" | "read" | "muted";

export function chatRowTone(chat: { unread: boolean; muted?: boolean }): ChatRowTone {
  if (chat.muted) return "muted";
  return chat.unread ? "new" : "read";
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The time a chat's row shows, in `locale`: the clock today, "Yesterday", the short
 * weekday within the week, then the date.
 */
export function chatRowTime(iso: string, locale: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const startOf = (day: Date) =>
    new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(date)) / DAY_MS);
  const label =
    days <= 0
      ? date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
      : days === 1
        ? new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-1, "day")
        : days < 7
          ? date.toLocaleDateString(locale, { weekday: "short" })
          : date.toLocaleDateString(locale, { month: "short", day: "numeric" });
  return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1);
}
