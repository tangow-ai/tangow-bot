import { useLingui } from "@lingui/react/macro";
import type { DropTarget } from "@tangow/core";
import { groupBotsForSidebar } from "@tangow/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { NavigateFunction } from "react-router-dom";
import { readBotsSidebarCollapsed, writeBotsSidebarCollapsed } from "../../lib/bots-sidebar-pref";
import { selectedSpaceId, selectSpace } from "../../lib/rpc";
import type { SidebarGroup } from "./layout";
import type { Roster } from "./use-roster";

function dropTargetOf(key: string): DropTarget | undefined {
  if (key.startsWith("section:"))
    return { kind: "section", sectionId: key.slice("section:".length) };
  if (key === "bots") return { kind: "direct" };
  return key === "pinned" ? { kind: "pinned" } : { kind: "unassigned" };
}

function collapsedSidebarSectionsStorageKey(userId: string | null | undefined): string | null {
  if (!userId) return null;
  return `tangow:collapsed-sidebar-sections:${userId}`;
}

function readCollapsedSidebarSections(userId: string | null | undefined): Set<string> {
  const storageKey = collapsedSidebarSectionsStorageKey(userId);
  if (!storageKey) return new Set();
  try {
    const value = window.localStorage.getItem(storageKey);
    const keys: unknown = value ? JSON.parse(value) : [];
    return new Set(
      Array.isArray(keys) ? keys.filter((key): key is string => typeof key === "string") : [],
    );
  } catch {
    return new Set();
  }
}

/**
 * The sidebar's own state: its sections across spaces, which are collapsed,
 * and whether it is hidden.
 */
export function useSidebarState({
  userId,
  roster,
  navigate,
}: {
  userId: string | undefined;
  roster: Roster;
  navigate: NavigateFunction;
}) {
  const { t } = useLingui();
  const { bootstrapMe, botSections, bots, groups, spaces, switchSpace } = roster;
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [collapsedSidebarSections, setCollapsedSidebarSections] = useState(() => new Set<string>());
  const [botsSidebarCollapsed, setBotsSidebarCollapsed] = useState(false);
  const [draggedBotId, setDraggedBotId] = useState<string | null>(null);

  useEffect(() => {
    setCollapsedSidebarSections(readCollapsedSidebarSections(userId));
  }, [userId]);
  useEffect(() => {
    setBotsSidebarCollapsed(readBotsSidebarCollapsed(userId));
  }, [userId]);

  // Above every space: the primary bot, wherever it lives.
  const primaryBotId = bootstrapMe?.primaryBotId ?? null;
  const primaryBot = useMemo(
    () =>
      primaryBotId
        ? (bots.find((bot) => bot.id === primaryBotId) ??
          spaces.flatMap((space) => space.bots).find((bot) => bot.id === primaryBotId))
        : undefined,
    [bots, spaces, primaryBotId],
  );

  const sidebarGroups = useMemo(() => {
    const below = <T extends { id: string }>(list: T[]) =>
      list.filter((bot) => bot.id !== primaryBot?.id);
    const sidebarSpaces =
      spaces.length > 0
        ? spaces.map((space) =>
            space.id === bootstrapMe?.spaceId
              ? { ...space, bots: below(bots), groups, botSections }
              : { ...space, bots: below(space.bots) },
          )
        : bootstrapMe
          ? [
              {
                id: bootstrapMe.spaceId,
                name: "Personal",
                isDefault: true,
                hasContent: true,
                canDelete: false,
                bots: below(bots),
                groups,
                botSections,
              },
            ]
          : [];
    const showSpaceNames = sidebarSpaces.length > 1;
    return sidebarSpaces.flatMap((space) => {
      const sections = groupBotsForSidebar(
        [
          ...space.bots.map((chat) => ({
            kind: "bot" as const,
            chat,
            sectionId: chat.sectionId,
          })),
          ...space.groups.map((chat) => ({
            kind: "group" as const,
            chat,
            pinned: chat.pinned,
            sectionId: chat.sectionId,
          })),
        ],
        space.botSections,
        (item) => item.kind === "bot",
      )
        .map((group) =>
          group.key === "bots"
            ? { ...group, title: t`Direct messages` }
            : group.key === "unassigned" && group.title
              ? { ...group, title: t`Unassigned` }
              : group,
        )
        .map((group, index) => ({
          ...group,
          sectionId: group.key.startsWith("section:") ? group.key.slice("section:".length) : null,
          isBotsZone: group.key === "bots",
          drop: dropTargetOf(group.key),
          key: showSpaceNames ? `space:${space.id}:${group.key}` : group.key,
          title: showSpaceNames
            ? group.title
              ? `${space.name} · ${group.title}`
              : space.name
            : group.title,
          emptySpaceId: undefined as string | undefined,
          spaceId: space.id,
          spaceName: space.name,
          canDeleteSpace: index === 0 && space.canDelete === true,
        }));
      if (sections.length > 0) return sections;
      // Keep empty spaces selectable; chat clicks are the only switch control.
      if (!showSpaceNames) return [];
      return [
        {
          key: `space:${space.id}:empty`,
          title: space.name,
          bots: [],
          sectionId: null,
          isBotsZone: false,
          drop: undefined as DropTarget | undefined,
          emptySpaceId: space.id,
          spaceId: space.id,
          spaceName: space.name,
          canDeleteSpace: space.canDelete === true,
        },
      ];
    });
  }, [bootstrapMe, botSections, bots, groups, spaces, primaryBot, t]);

  // Every chat the sidebar shows, the primary bot above the spaces first: what search finds.
  const chatGroups = useMemo((): SidebarGroup[] => {
    if (!primaryBot) return sidebarGroups;
    const above: SidebarGroup = {
      key: "above",
      title: null,
      bots: [{ kind: "bot", chat: primaryBot, sectionId: primaryBot.sectionId }],
      sectionId: null,
      emptySpaceId: undefined,
      spaceId: primaryBot.spaceId,
      spaceName: "",
      canDeleteSpace: false,
    };
    return [above, ...sidebarGroups];
  }, [primaryBot, sidebarGroups]);

  const openSpaceChat = useCallback(
    (spaceId: string, path: string, state?: object) => {
      const previousSpaceId = selectedSpaceId();
      // Persist the active space (including primary) so voice/RPC headers match the chat.
      const selectionStored = selectSpace(spaceId);
      if (!selectionStored) return;
      const previousEffective = previousSpaceId ?? bootstrapMe?.spaceId;
      // Opened from the phone's bot list: the chat's Back returns to it by popping this entry.
      const open = (target: string) => {
        const listed = window.location.pathname === "/app" && target !== "/app";
        navigate(
          target,
          listed || state
            ? { state: { ...(listed ? { fromList: true } : {}), ...state } }
            : undefined,
        );
      };
      if (previousEffective === spaceId) {
        open(path);
        return;
      }
      // The bare /app asks for the new space's home rather than a specific chat.
      void switchSpace().then(
        (home) => open(path === "/app" ? home : path),
        // Fall back to a reload so the requests' space header and the UI never disagree.
        () => window.location.assign(path),
      );
    },
    [bootstrapMe?.spaceId, navigate, switchSpace],
  );
  const toggleSidebarSection = useCallback(
    (key: string) => {
      setCollapsedSidebarSections((previous) => {
        const next = new Set(previous);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        const storageKey = collapsedSidebarSectionsStorageKey(userId);
        if (storageKey) {
          try {
            window.localStorage.setItem(storageKey, JSON.stringify([...next]));
          } catch {
            // Keep the UI usable when storage is unavailable.
          }
        }
        return next;
      });
    },
    [userId],
  );
  function setBotsSidebarCollapsedPref(collapsed: boolean) {
    setBotsSidebarCollapsed(collapsed);
    writeBotsSidebarCollapsed(userId, collapsed);
  }

  return {
    archivedOpen,
    setArchivedOpen,
    collapsedSidebarSections,
    toggleSidebarSection,
    botsSidebarCollapsed,
    setBotsSidebarCollapsedPref,
    draggedBotId,
    setDraggedBotId,
    primaryBot,
    sidebarGroups,
    chatGroups,
    openSpaceChat,
  };
}
