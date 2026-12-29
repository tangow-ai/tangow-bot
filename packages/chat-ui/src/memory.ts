import type { Me } from "@tangow/contracts";
import { useEffect } from "react";

type Review = Pick<Me, "dreamOn" | "nightStartedAt" | "nightEndedAt" | "nightFailed" | "timezone">;

export function memoryDate(iso: string, locale: string, timeZone?: string | null) {
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, {
    day: "numeric",
    month: "short",
    ...(timeZone !== undefined && {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: timeZone ?? undefined,
    }),
  }).format(new Date(iso));
}

export function useNightReview<T extends Review>(
  me: T | null,
  locale: string,
  read: () => Promise<T>,
  setMe: (value: T) => void,
) {
  const running = me?.dreamOn && me.nightStartedAt && !me.nightEndedAt;
  useEffect(() => {
    if (!running) return;
    let active = true;
    const timer = setInterval(() => {
      read()
        .then((next) => {
          if (active) setMe(next);
        })
        .catch(() => {});
    }, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [running, read, setMe, me]);
  if (!me?.dreamOn) return;
  if (running) return { state: "running" } as const;
  if (me.nightFailed) return { state: "failed" } as const;
  if (me.nightEndedAt)
    return {
      state: "done",
      date: memoryDate(me.nightEndedAt, locale, me.timezone ?? null),
    } as const;
}
