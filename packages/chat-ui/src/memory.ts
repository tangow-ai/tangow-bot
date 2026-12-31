import type { Me, MemoryObservation, MemoryRecord, NightApp } from "@tangow/contracts";
import { useEffect, useState } from "react";

type Review = Pick<
  Me,
  "dreamOn" | "nightStartedAt" | "nightEndedAt" | "nightFailed" | "nightFailedBots" | "timezone"
>;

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
  if (me.nightFailed) {
    const bots = [...new Set(me.nightFailedBots)];
    // Past a few bots the review itself is at fault, not one of them.
    return { state: "failed", bots: bots.length <= 3 ? bots.join(", ") : "" } as const;
  }
  if (me.nightEndedAt)
    return {
      state: "done",
      date: memoryDate(me.nightEndedAt, locale, me.timezone ?? null),
    } as const;
}

export function memoryAppNames(apps: string[]) {
  return [...new Set(apps)].join(", ");
}

export function memoryOrigin({ apps, source }: MemoryRecord) {
  return source ? source.botName : apps && memoryAppNames(apps);
}

function useNightRows<T>(active: boolean, read: () => Promise<T[]>) {
  const [rows, setRows] = useState<T[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!active) return;
    let current = true;
    read().then(
      (items) => {
        if (current) {
          setRows(items);
          setFailed(false);
        }
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [active, read]);

  return { rows, setRows, failed };
}

export function nightAppSwitchLabel(app: NightApp, space?: string) {
  return [app.name, app.accountName, space].filter(Boolean).join(", ");
}

export function useNightApps(
  active: boolean,
  read: () => Promise<NightApp[]>,
  save: (input: Pick<NightApp, "id" | "kind" | "nightRead">) => Promise<unknown>,
) {
  const { rows: apps, setRows: setApps, failed } = useNightRows(active, read);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  async function toggle(app: NightApp, nightRead: boolean) {
    setSaving(true);
    setSaveFailed(false);
    setApps(apps.map((row) => (row === app ? { ...row, nightRead } : row)));
    try {
      await save({ id: app.id, kind: app.kind, nightRead });
    } catch {
      setApps(apps);
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const groups = new Map<string, NightApp[]>();
  for (const app of apps) {
    const group = groups.get(app.spaceId);
    if (group) group.push(app);
    else groups.set(app.spaceId, [app]);
  }
  return {
    groups: [...groups].map(([spaceId, rows]) => ({
      spaceId,
      label: groups.size > 1 ? rows[0]!.space : undefined,
      apps: rows,
    })),
    saving,
    toggle,
    error: failed ? "load" : saveFailed ? "save" : undefined,
    enabled: apps.filter((app) => app.nightRead).length,
    total: apps.length,
  };
}

export function useObservations(active: boolean, read: () => Promise<MemoryObservation[]>) {
  const { rows, setRows, failed } = useNightRows(active, read);
  const [busy, setBusy] = useState(false);

  async function resolve(id: string, action: (input: { id: string }) => Promise<unknown>) {
    setBusy(true);
    try {
      await action({ id });
      setRows((current) => current.filter((row) => row.id !== id));
    } catch (error) {
      // Another device may already have saved or deleted this observation.
      const current = await read();
      setRows(current);
      if (current.some((row) => row.id === id)) throw error;
    } finally {
      setBusy(false);
    }
  }
  return { rows, busy, failed: failed && rows.length === 0, resolve };
}
