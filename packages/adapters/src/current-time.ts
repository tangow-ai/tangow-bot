import { isValidTimezone } from "@tangow/core";
import type { PrismaClient } from "@tangow/db";

/** The person's time zone and UI language, as their device last reported them. Null when unknown. */
export async function readUserTimeContext(
  prisma: Pick<PrismaClient, "user">,
  userId: string,
): Promise<{ timezone: string | null; locale: string | null }> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { timezone: true, locale: true },
  });
  return { timezone: user?.timezone ?? null, locale: user?.locale ?? null };
}

/** `2026-09-17T16:55:41+02:00`: the wall clock in `timeZone` with its offset from UTC. */
export function localIso(now: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      timeZoneName: "longOffset",
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  // "GMT+02:00", or plain "GMT" when the zone is on UTC.
  const offset = parts.timeZoneName!.replace("GMT", "") || "+00:00";
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
}

/**
 * Models have no clock. Without an explicit anchor they infer "now" from training data
 * or from timestamps that happen to appear in the conversation, and then reason about
 * deadlines, recency and scheduling from a stale date. Every run states the real present
 * moment in its system instructions so that never has to be guessed: in the person's
 * time zone when their device has reported one, in UTC otherwise.
 */
export function formatCurrentTimeInstruction(
  now: Date = new Date(),
  timeZone?: string | null,
): string {
  const zone = timeZone && isValidTimezone(timeZone) ? timeZone : null;
  const weekday = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    timeZone: zone ?? "UTC",
  }).format(now);
  const moment = zone
    ? `${weekday}, ${localIso(now, zone)} (${zone}, the user's time zone).`
    : `${weekday}, ${now.toISOString().replace(/\.\d{3}Z$/, "Z")} (UTC).`;
  return [
    `Current date and time: ${moment}`,
    "Treat this as the present moment for everything you say and do.",
    zone
      ? "Use it to judge what is past, upcoming, or overdue, and write absolute dates rather than relative ones."
      : "Use it to judge what is past, upcoming, or overdue, convert it to the user's time zone when one is known, and write absolute dates rather than relative ones.",
    "Never infer today's date from your training data or from timestamps quoted in the conversation.",
  ].join(" ");
}
