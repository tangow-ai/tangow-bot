import type { RunActivityRow } from "@tangow/contracts";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchSpaceActivity } from "../../lib/activity";
import { loadActivityMode, saveActivityMode } from "../../lib/activity-mode";
import { useI18n } from "../../lib/i18n";
import type { InboxSpaceItem } from "../../lib/inbox-spaces";
import { spaceInboxItems } from "../../lib/inbox-spaces";
import { useInbox } from "./inbox-provider";

const NO_ACTIVITY = { active: [] as RunActivityRow[], recent: [] as RunActivityRow[] };

/** What only the Home tab owns: its rows, and the activity mode with its own 15 s poll. */
export function useHomeList() {
  const { t, locale } = useI18n();
  const { bots, groups, botSections, spaces, me, hasSession, spaceActionRef } = useInbox();
  const [activityMode, setActivityMode] = useState(false);
  const [activity, setActivity] = useState(NO_ACTIVITY);
  const activityRequestId = useRef(0);

  useEffect(() => {
    void loadActivityMode().then(setActivityMode);
  }, []);

  const toggleActivityMode = useCallback(() => {
    setActivityMode((on) => {
      const next = !on;
      void saveActivityMode(next);
      return next;
    });
  }, []);

  const loadActivity = useCallback(async () => {
    if (spaceActionRef.current.busy || spaceActionRef.current.recoveryId) return;
    if (!hasSession || !activityMode) {
      activityRequestId.current += 1;
      setActivity(NO_ACTIVITY);
      return;
    }
    const requestId = ++activityRequestId.current;
    try {
      const next = await fetchSpaceActivity();
      if (requestId !== activityRequestId.current) return;
      setActivity(next);
    } catch {
      // Keep the last good snapshot on transient RPC failures; only drop stale responses.
      if (requestId !== activityRequestId.current) return;
    }
  }, [activityMode, hasSession, spaceActionRef]);

  useFocusEffect(
    useCallback(() => {
      if (!hasSession || !activityMode) return;
      let cancelled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const tick = async () => {
        await loadActivity();
        if (!cancelled) {
          timer = setTimeout(() => void tick(), 15_000);
        }
      };

      void tick();
      return () => {
        cancelled = true;
        activityRequestId.current += 1;
        if (timer !== undefined) clearTimeout(timer);
      };
    }, [activityMode, hasSession, loadActivity]),
  );

  // Another space's activity is not this one's: drop it as soon as the selected space changes.
  const spaceId = me?.spaceId;
  useEffect(() => {
    activityRequestId.current += 1;
    setActivity(NO_ACTIVITY);
    void loadActivity();
  }, [spaceId]);

  const listData = useMemo((): InboxSpaceItem[] => {
    const sidebarSpaces =
      spaces.length > 0
        ? spaces.map((space) =>
            space.id === me?.spaceId ? { ...space, bots, groups, botSections } : space,
          )
        : me
          ? [
              {
                id: me.spaceId,
                name: t("Personal"),
                isDefault: true,
                hasContent: true,
                bots,
                groups,
                botSections,
              },
            ]
          : [];
    return spaceInboxItems(sidebarSpaces, me?.primaryBotId);
  }, [bots, botSections, groups, locale, me, spaces]);

  return { activityMode, toggleActivityMode, activity, loadActivity, listData };
}
