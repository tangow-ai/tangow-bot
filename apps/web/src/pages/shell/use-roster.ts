import type {
  AppBootstrap,
  Bot,
  BotSection,
  Group,
  Me,
  Routine,
  Space,
  SpaceBot,
  ThreadSnapshot,
} from "@tangow/contracts";
import { reorderBotTo } from "@tangow/core";
import { useCallback, useEffect, useRef, useState } from "react";
import type { NavigateFunction } from "react-router-dom";
import { takeInitialBootstrap } from "../../lib/bootstrap";
import { chatTargetOfPath } from "../../lib/bootstrap-target";
import { syncDeviceContext } from "../../lib/device-context";
import { markOnce } from "../../lib/performance";
import { rpc, selectSpace } from "../../lib/rpc";
import { firstThreadRoute, PHONE_MEDIA } from "./layout";

/** A space's section order, with where Direct messages sits among them. */
type SectionOrder = { sectionIds: string[]; directMessagesAt: number };

/**
 * The list just read, keeping the previous object of every item that reads the same, and the
 * previous list when nothing changed: a poll then redraws only what it changed.
 */
function keepUnchanged<T extends { id: string }>(previous: T[], next: T[]): T[] {
  const shown = new Map(previous.map((item) => [item.id, item]));
  const list = next.map((item) => {
    const kept = shown.get(item.id);
    return kept && JSON.stringify(kept) === JSON.stringify(item) ? kept : item;
  });
  return list.length === previous.length && list.every((item, index) => item === previous[index])
    ? previous
    : list;
}

/** The other space holding the route's chat, when the active space does not hold it. */
function otherSpaceOf(
  spaces: Space[],
  activeSpaceId: string,
  botId: string | undefined,
  groupId: string | undefined,
): string | undefined {
  if (!botId && !groupId) return undefined;
  return spaces.find(
    (space) =>
      space.id !== activeSpaceId &&
      (groupId
        ? space.groups.some((group) => group.id === groupId)
        : space.bots.some((bot) => bot.id === botId)),
  )?.id;
}

/**
 * The bots, groups, sections and spaces the person can open, which one the
 * route opens, and their unread state and order. Owns the first bootstrap and
 * the redirects that keep the route on a chat that exists.
 */
export function useRoster({
  botId,
  groupId,
  navigate,
  onBootstrapThread,
}: {
  botId: string | undefined;
  groupId: string | undefined;
  navigate: NavigateFunction;
  onBootstrapThread: (thread: ThreadSnapshot, routines: Routine[]) => void;
}) {
  const [groups, setGroups] = useState<Group[]>([]);
  const [bots, setBots] = useState<Bot[]>([]);
  const botsRef = useRef(bots);
  botsRef.current = bots;
  const botOrderEpochRef = useRef(0);
  const pendingBotOrderRef = useRef<string[] | null>(null);
  const savingBotOrderRef = useRef(false);
  // Section orders wait here, one per space, and save one at a time.
  const pendingSectionOrdersRef = useRef(new Map<string, SectionOrder>());
  const savingSectionOrderRef = useRef(false);
  const sectionOrderEpochRef = useRef(0);
  const [botSections, setBotSections] = useState<BotSection[]>([]);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [archivedBots, setArchivedBots] = useState<Bot[]>([]);
  const [archivedGroups, setArchivedGroups] = useState<Group[]>([]);
  const [initialBotsLoaded, setInitialBotsLoaded] = useState(false);
  const [bootstrapMe, setBootstrapMe] = useState<Me | null>();
  // Redraws the times on screen ("Yesterday", "5 min. ago") each minute, even when no list changed.
  const [, setListsReadAtMinute] = useState(0);
  const botsRefreshEpoch = useRef(0);
  const botsRefreshApplied = useRef(0);
  const archivedBotsRefreshEpoch = useRef(0);
  const botsRefreshInFlight = useRef(0);
  const manuallyUnread = useRef(new Set<string>());

  const inGroup = Boolean(groupId);
  // The bare route (the phone's bot list) keeps the last chat open behind it, so going back
  // to the list and into the same chat neither reloads it nor presents what it covered.
  const lastBotId = useRef(botId);
  if (botId) lastBotId.current = botId;
  // The route's chat lives in another space: nothing is active until that space loads, so
  // the screen never shows (or sends to) this space's first chat under the other's URL.
  const routeElsewhere =
    bootstrapMe != null && otherSpaceOf(spaces, bootstrapMe.spaceId, botId, groupId) != null;
  const active =
    inGroup || routeElsewhere
      ? undefined
      : (bots.find((b) => b.id === (botId ?? lastBotId.current)) ?? bots[0]);
  const activeGroup = groups.find((group) => group.id === groupId);
  const routeBotId = useRef<string | undefined>(botId);
  routeBotId.current = botId;
  const routeGroupId = useRef<string | undefined>(groupId);
  routeGroupId.current = groupId;
  const activeBotId = useRef<string | undefined>(inGroup ? undefined : active?.id);
  activeBotId.current = inGroup ? undefined : active?.id;
  const activeGroupId = useRef<string | undefined>(groupId);
  activeGroupId.current = groupId;

  const updateBotUnread = useCallback((id: string, unread: boolean) => {
    setBots((current) => {
      const bot = current.find((candidate) => candidate.id === id);
      if (!bot || bot.unread === unread) return current;
      return current.map((candidate) =>
        candidate.id === id ? { ...candidate, unread } : candidate,
      );
    });
    setSpaces((current) => {
      const shows = (bot: SpaceBot) => bot.id === id && bot.unread !== unread;
      if (!current.some((space) => space.bots.some(shows))) return current;
      return current.map((space) =>
        space.bots.some(shows)
          ? { ...space, bots: space.bots.map((bot) => (shows(bot) ? { ...bot, unread } : bot)) }
          : space,
      );
    });
  }, []);
  const markBotRead = useCallback(
    async (id: string, spaceId?: string) => {
      await rpc.threads.markRead({ botId: id }, { context: { spaceId } });
      manuallyUnread.current.delete(id);
      updateBotUnread(id, false);
    },
    [updateBotUnread],
  );
  const markBotUnread = useCallback(
    async (id: string, spaceId?: string) => {
      manuallyUnread.current.add(id);
      try {
        await rpc.threads.markUnread({ botId: id }, { context: { spaceId } });
      } catch (err) {
        manuallyUnread.current.delete(id);
        throw err;
      }
      updateBotUnread(id, true);
    },
    [updateBotUnread],
  );
  // A bot the user marked unread by hand stays unread until they open it again,
  // otherwise the auto-read below would undo the action on the next window focus.
  const markBotReadIfVisible = useCallback(
    (id: string) => {
      // Only a chat open in the route is read: the phone's bot list keeps the last one behind it.
      if (routeBotId.current !== id) return;
      if (manuallyUnread.current.has(id)) return;
      if (document.visibilityState === "visible" && document.hasFocus()) {
        void markBotRead(id).catch(() => undefined);
      }
    },
    [markBotRead],
  );

  /** The server saves as read what a voice replies alone: nobody heard a silent one. */
  const markBotUnreadIfAway = useCallback(
    async (id: string, spaceId: string) => {
      const open = routeBotId.current === id;
      if (open && document.visibilityState === "visible" && document.hasFocus()) return;
      await markBotUnread(id, spaceId).catch(() => undefined);
      if (!open) return;
      // Behind another app, its open conversation is read on coming back, as after any reply.
      manuallyUnread.current.delete(id);
      markBotReadIfVisible(id);
    },
    [markBotUnread, markBotReadIfVisible],
  );

  const refreshBots = useCallback(
    async (includeArchived = false, replaceBotOrder = false) => {
      markOnce("rk:renderer:bots-request-start");
      const request = ++botsRefreshEpoch.current;
      const botOrderEpoch = botOrderEpochRef.current;
      const preserveBotOrder = savingBotOrderRef.current || pendingBotOrderRef.current !== null;
      const sectionOrderEpoch = sectionOrderEpochRef.current;
      const savingSectionOrder = () =>
        savingSectionOrderRef.current || pendingSectionOrdersRef.current.size > 0;
      const sectionOrderSavingAtStart = savingSectionOrder();
      const archivedRequest = includeArchived ? ++archivedBotsRefreshEpoch.current : null;
      botsRefreshInFlight.current += 1;
      try {
        const [navigation, archived, archivedGroupList] = await Promise.all([
          rpc.spaces.list(),
          includeArchived ? rpc.bots.listArchived() : Promise.resolve(null),
          includeArchived ? rpc.groups.listArchived() : Promise.resolve(null),
        ]);
        const { bots: list, botSections: sections, groups: groupList } = navigation.current;
        markOnce("rk:renderer:bots-response");
        const botsFresh = request === botsRefreshEpoch.current;
        const archivedFresh =
          archivedRequest != null && archivedRequest === archivedBotsRefreshEpoch.current;
        // A newer non-archived refresh can win the bots epoch while an older
        // includeArchived request still owns archivedBotsRefreshEpoch — apply
        // whichever slices are still current.
        if (!botsFresh && !archivedFresh) return;
        if (archivedFresh && archived) setArchivedBots(archived);
        if (archivedFresh && archivedGroupList) setArchivedGroups(archivedGroupList);
        if (!botsFresh) return;
        if (
          botOrderEpoch === botOrderEpochRef.current &&
          (replaceBotOrder || (!preserveBotOrder && !savingBotOrderRef.current))
        ) {
          setBots((current) => keepUnchanged(current, list));
        }
        // A list read before a section move saved would put the old order back.
        const keepSectionOrder =
          sectionOrderSavingAtStart ||
          savingSectionOrder() ||
          sectionOrderEpoch !== sectionOrderEpochRef.current;
        if (keepSectionOrder) {
          setSpaces((current) =>
            keepUnchanged(
              current,
              navigation.spaces.map((space) => {
                const shown = current.find((item) => item.id === space.id);
                return shown
                  ? {
                      ...space,
                      botSections: shown.botSections,
                      directMessages: shown.directMessages,
                    }
                  : space;
              }),
            ),
          );
        } else {
          setBotSections((current) => keepUnchanged(current, sections));
          setSpaces((current) => keepUnchanged(current, navigation.spaces));
        }
        setGroups((current) => keepUnchanged(current, groupList));
        setListsReadAtMinute(Math.floor(Date.now() / 60_000));
        setInitialBotsLoaded(true);
        botsRefreshApplied.current = request;
        const currentGroupId = routeGroupId.current;
        const currentBotId = routeBotId.current;
        // Another space's chat: the effect below switches to that space instead.
        if (otherSpaceOf(navigation.spaces, navigation.current.id, currentBotId, currentGroupId)) {
          return;
        }
        if (currentGroupId) {
          if (!groupList.some((group) => group.id === currentGroupId)) {
            navigate(firstThreadRoute(list, groupList), { replace: true });
          }
          return;
        }
        if (currentBotId ? !list.some((bot) => bot.id === currentBotId) : !phoneList()) {
          const lastBot = currentBotId ? undefined : activeBotId.current;
          navigate(
            lastBot && list.some((bot) => bot.id === lastBot)
              ? `/app/${lastBot}`
              : firstThreadRoute(list, groupList),
            { replace: true },
          );
        }
      } finally {
        botsRefreshInFlight.current -= 1;
      }
    },
    [navigate],
  );

  function applyBootstrapLists(bootstrap: AppBootstrap) {
    setBots(bootstrap.bots);
    setBotSections(bootstrap.botSections);
    setArchivedBots(bootstrap.archivedBots);
    setArchivedGroups(bootstrap.archivedGroups);
    setGroups(bootstrap.groups);
    setSpaces(bootstrap.spaces);
    setInitialBotsLoaded(true);
  }

  /**
   * Reloads the roster for the space just stored with `selectSpace`. Resolves to the route to
   * open: `path`, or for the bare `/app` that space's home (its first chat, or the bot list at
   * phone width), with that chat's thread already loaded.
   */
  // The space the column already shows while its lists load, so a switch never waits on them.
  const [switchingSpaceId, setSwitchingSpaceId] = useState<string | null>(null);
  const switchEpoch = useRef(0);
  const onBootstrapThreadRef = useRef(onBootstrapThread);
  onBootstrapThreadRef.current = onBootstrapThread;
  const switchSpace = useCallback(async (spaceId?: string, path = "/app") => {
    const switchRequest = ++switchEpoch.current;
    setSwitchingSpaceId(spaceId ?? null);
    let bootstrap: AppBootstrap;
    try {
      // The lists come back with the thread of the chat about to open, so it needs no second read.
      bootstrap = await rpc.bootstrap(chatTargetOfPath(path));
    } finally {
      if (switchRequest === switchEpoch.current) setSwitchingSpaceId(null);
    }
    // A later switch owns the lists and the route.
    if (switchRequest !== switchEpoch.current) return null;
    // Drop refreshes still in flight, some sent with the previous space's header, so none
    // lands after this and swaps the lists or the route back.
    botsRefreshEpoch.current += 1;
    archivedBotsRefreshEpoch.current += 1;
    setBootstrapMe(bootstrap.me);
    applyBootstrapLists(bootstrap);
    const route =
      path !== "/app"
        ? path
        : phoneList()
          ? "/app"
          : firstThreadRoute(bootstrap.bots, bootstrap.groups);
    const { thread } = bootstrap;
    const opened = chatTargetOfPath(route);
    if (
      thread &&
      (thread.groupId ? opened.groupId === thread.groupId : opened.botId === thread.botId)
    ) {
      onBootstrapThreadRef.current(thread, bootstrap.routines);
    }
    return route;
  }, []);

  // A chat from another space, opened by a link or by Back after switching spaces, opens in
  // its own space rather than falling back to this one's first chat. Each route is checked
  // once: a switch made elsewhere (the sidebar, Settings) changes the space before it moves
  // the route, and must not be undone in between.
  const checkedRoute = useRef<string | null>(null);
  const activeSpaceId = bootstrapMe?.spaceId;
  useEffect(() => {
    if (!activeSpaceId) return;
    const route = groupId ? `group:${groupId}` : `bot:${botId ?? ""}`;
    if (checkedRoute.current === route) return;
    checkedRoute.current = route;
    const owner = otherSpaceOf(spaces, activeSpaceId, botId, groupId);
    if (!owner || !selectSpace(owner)) return;
    // Reload so the requests' space header and the UI never disagree.
    void switchSpace(owner, window.location.pathname).catch(() => window.location.reload());
  }, [activeSpaceId, botId, groupId, spaces, switchSpace]);

  useEffect(() => {
    let cancelled = false;
    const appliedAtStart = botsRefreshApplied.current;
    void takeInitialBootstrap(groupId ? { groupId } : { botId })
      .then((bootstrap) => {
        if (cancelled) return;
        const groupList = bootstrap.groups;
        setBootstrapMe(bootstrap.me);
        syncDeviceContext(bootstrap.me);
        // Skip list/route writes only if a later refreshBots() successfully
        // committed (failed refreshes bump epoch but not botsRefreshApplied).
        const applyBotLists = appliedAtStart === botsRefreshApplied.current;
        if (applyBotLists) applyBootstrapLists(bootstrap);
        if (bootstrap.thread && bootstrap.thread.groupId === groupId) {
          onBootstrapThread(bootstrap.thread, bootstrap.routines);
        }
        if (!applyBotLists) return;
        if (bootstrap.me.needsOnboarding) {
          navigate("/onboarding", { replace: true });
          return;
        }
        if (otherSpaceOf(bootstrap.spaces, bootstrap.me.spaceId, botId, groupId)) return;
        if (groupId) {
          if (!groupList.some((group) => group.id === groupId)) {
            navigate(firstThreadRoute(bootstrap.bots, groupList), { replace: true });
          }
          return;
        }
        const selectedBotId = bootstrap.thread?.botId ?? bootstrap.bots[0]?.id;
        if (selectedBotId && selectedBotId !== botId && (botId || !phoneList())) {
          navigate(`/app/${selectedBotId}`, { replace: true });
        }
      })
      .catch(() => {
        if (cancelled) return;
        setBootstrapMe(null);
        void refreshBots(true);
      });
    let refreshTimer: number | undefined;
    const refreshVisibleBots = () => {
      if (document.visibilityState !== "visible") return;
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => void refreshBots().catch(() => undefined), 50);
    };
    window.addEventListener("focus", refreshVisibleBots);
    document.addEventListener("visibilitychange", refreshVisibleBots);
    // Poll skips while a refresh is in flight; focus/visibility and event-driven
    // callers still bump botsRefreshEpoch so only the latest response applies.
    const poll = window.setInterval(() => {
      if (botsRefreshInFlight.current > 0) return;
      refreshVisibleBots();
    }, 3_000);
    return () => {
      cancelled = true;
      window.clearTimeout(refreshTimer);
      window.clearInterval(poll);
      window.removeEventListener("focus", refreshVisibleBots);
      document.removeEventListener("visibilitychange", refreshVisibleBots);
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    // Opening a bot clears the manual unread flag so it can auto-read again.
    manuallyUnread.current.delete(active.id);
    const markVisibleBotRead = () => {
      markBotReadIfVisible(active.id);
    };
    markVisibleBotRead();
    window.addEventListener("focus", markVisibleBotRead);
    document.addEventListener("visibilitychange", markVisibleBotRead);
    return () => {
      window.removeEventListener("focus", markVisibleBotRead);
      document.removeEventListener("visibilitychange", markVisibleBotRead);
    };
  }, [active?.id, botId, markBotReadIfVisible]);

  const flushBotOrder = useCallback(async () => {
    if (savingBotOrderRef.current) return;
    savingBotOrderRef.current = true;
    try {
      while (pendingBotOrderRef.current) {
        const botIds = pendingBotOrderRef.current;
        pendingBotOrderRef.current = null;
        try {
          await rpc.bots.reorder({ botIds });
        } catch {
          // Keep a newer order queued during this failed save; only roll back
          // when nothing else is pending.
          if (pendingBotOrderRef.current === null) {
            await refreshBots(false, true).catch(() => undefined);
          }
        }
      }
    } finally {
      savingBotOrderRef.current = false;
      // A reorder may have arrived while saving=true and returned early.
      if (pendingBotOrderRef.current) {
        void flushBotOrder();
      }
    }
  }, [refreshBots]);
  const reorderRosterBot = useCallback(
    (sourceId: string, targetId: string, groupBotIds: string[]) => {
      if (!groupBotIds.includes(sourceId) || !groupBotIds.includes(targetId)) return;
      const current = botsRef.current;
      const reordered = reorderBotTo(current, sourceId, targetId);
      if (reordered === current) return;
      const next = [...reordered];
      botOrderEpochRef.current += 1;
      botsRef.current = next;
      setBots(next);
      // A bot shared with you keeps its owner's order; only yours are saved.
      pendingBotOrderRef.current = next.filter((bot) => bot.isOwner).map((bot) => bot.id);
      void flushBotOrder();
    },
    [flushBotOrder],
  );

  /** Moves a bot or channel into a section, or out of every section with `null`. */
  const moveChatToSection = useCallback(
    async (kind: "bot" | "group", id: string, sectionId: string | null) => {
      await (kind === "bot"
        ? rpc.bots.update({ botId: id, sectionId })
        : rpc.groups.update({ groupId: id, sectionId }));
      await refreshBots();
    },
    [refreshBots],
  );

  const flushSectionOrders = useCallback(async () => {
    if (savingSectionOrderRef.current) return;
    savingSectionOrderRef.current = true;
    try {
      for (const [spaceId, order] of pendingSectionOrdersRef.current) {
        pendingSectionOrdersRef.current.delete(spaceId);
        await rpc.botSections.reorder(order, { context: { spaceId } }).catch(() => undefined);
      }
    } finally {
      savingSectionOrderRef.current = false;
    }
    // Shows what the server kept, which also undoes a failed save.
    await refreshBots().catch(() => undefined);
  }, [refreshBots]);

  /** Saves a space's new section order, Direct messages included, showing it at once. */
  const reorderSections = useCallback(
    (spaceId: string, order: SectionOrder) => {
      const position =
        order.directMessagesAt === order.sectionIds.length ? null : order.directMessagesAt;
      const sorted = (sections: BotSection[]) =>
        order.sectionIds.flatMap((id) => sections.filter((section) => section.id === id));
      setSpaces((current) =>
        current.map((space) =>
          space.id === spaceId
            ? {
                ...space,
                botSections: sorted(space.botSections),
                directMessages: { ...space.directMessages, position },
              }
            : space,
        ),
      );
      if (spaceId === bootstrapMe?.spaceId) setBotSections(sorted);
      sectionOrderEpochRef.current += 1;
      pendingSectionOrdersRef.current.set(spaceId, order);
      void flushSectionOrders();
    },
    [bootstrapMe?.spaceId, flushSectionOrders],
  );

  function supersedeBotsRefresh() {
    if (botsRefreshInFlight.current > 0) void refreshBots().catch(() => undefined);
  }

  return {
    groups,
    setGroups,
    bots,
    setBots,
    botsRef,
    botSections,
    spaces,
    archivedBots,
    archivedGroups,
    // Not loaded for this route while it waits on another space's lists.
    initialBotsLoaded: initialBotsLoaded && !routeElsewhere,
    bootstrapMe,
    setBootstrapMe,
    groupId,
    inGroup,
    active,
    activeGroup,
    activeBotId,
    activeGroupId,
    manuallyUnread,
    markBotRead,
    markBotUnread,
    markBotUnreadIfAway,
    markBotReadIfVisible,
    refreshBots,
    switchSpace,
    supersedeBotsRefresh,
    reorderRosterBot,
    moveChatToSection,
    reorderSections,
    switchingSpaceId,
  };
}

export type Roster = ReturnType<typeof useRoster>;

/** At phone width the bare route is the bot list's own page, so it is not redirected to a chat. */
function phoneList(): boolean {
  return window.matchMedia(PHONE_MEDIA).matches;
}
