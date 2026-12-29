import { dateLocaleForUi, t } from "./i18n";

const DAY_MS = 86_400_000;

export function userInitials(name: string) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return initials || "?";
}

/** Today "9:32", then "Yesterday", a short weekday within a week, else "Dec 2" (with the year past 12 months). */
export function formatThreadTime(iso: string, now = new Date()) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";

  const locale = dateLocaleForUi();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfThatDay = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfThatDay) / DAY_MS);

  if (dayDiff <= 0) {
    return `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
  }
  if (dayDiff === 1) return t("Yesterday");
  if (dayDiff < 7) {
    const weekday = date.toLocaleDateString(locale, { weekday: "short" });
    return weekday.charAt(0).toLocaleUpperCase(locale) + weekday.slice(1);
  }
  const yearAgo = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()).getTime();
  return date.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    ...(startOfThatDay < yearAgo ? { year: "numeric" } : {}),
  });
}
