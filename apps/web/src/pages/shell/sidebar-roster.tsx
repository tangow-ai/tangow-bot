import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot, BotSection, Group, Me, Space } from "@tangow/contracts";
import { BOTS_SECTION_ICON } from "@tangow/contracts";
import {
  ACTIVE_RUN_STATUSES,
  chatRowTime,
  chatRowTone,
  DIRECT_MESSAGES_SLOT,
  dropTarget,
  moveSection,
  sectionSlots,
} from "@tangow/core";
import { BotAvatar } from "@tangow/ui-web";
import { ChevronDown, Hash } from "lucide-react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { useState } from "react";
import { SectionIcon } from "../../components/section-icon";
import { useMediaQuery } from "../../lib/use-media-query";
import type { ContextMenuPosition } from "../BotContextMenu";
import { runStatusLabel } from "../run-status-label";
import type { SidebarGroup } from "./layout";
import { useLongPress } from "./use-long-press";
import type { SectionMenu } from "./use-shell-overlays";

export type SidebarRosterProps = {
  sidebarGroups: SidebarGroup[];
  collapsedSidebarSections: Set<string>;
  openSpaceChat: (spaceId: string, path: string) => void;
  toggleSidebarSection: (key: string) => void;
  sectionMenuAnchor: RefObject<HTMLElement | null>;
  setSectionMenu: Dispatch<SetStateAction<SectionMenu | null>>;
  botSections: BotSection[];
  spaces: Space[];
  reorderRosterBot: (sourceId: string, targetId: string, groupBotIds: string[]) => void;
  moveChatToSection: (kind: "bot" | "group", id: string, sectionId: string | null) => Promise<void>;
  reorderSections: (
    spaceId: string,
    order: { sectionIds: string[]; directMessagesAt: number },
  ) => void;
  bootstrapMe: Me | null | undefined;
  botMenuAnchor: RefObject<HTMLElement | null>;
  setBotMenu: Dispatch<
    SetStateAction<{ kind: "bot" | "group"; id: string; position: ContextMenuPosition } | null>
  >;
  inGroup: boolean;
  active: Bot | undefined;
  activeGroup: Group | undefined;
};

export function SidebarRoster({
  sidebarGroups,
  collapsedSidebarSections,
  openSpaceChat,
  toggleSidebarSection,
  sectionMenuAnchor,
  setSectionMenu,
  botSections,
  spaces,
  reorderRosterBot,
  moveChatToSection,
  reorderSections,
  bootstrapMe,
  botMenuAnchor,
  setBotMenu,
  inGroup,
  active,
  activeGroup,
}: SidebarRosterProps) {
  const { t, i18n } = useLingui();
  // Touch holds a chat or a heading to open its menu and swipes to scroll, so only a mouse drags.
  const touch = useMediaQuery("(pointer: coarse)");
  const longPress = useLongPress();
  // The chat being dragged and where it sits, and the group a drop would land in.
  const [dragged, setDragged] = useState<{
    kind: "bot" | "group";
    id: string;
    groupKey: string;
    spaceId: string;
    pinned: boolean;
  } | null>(null);
  const [dropGroupKey, setDropGroupKey] = useState<string | null>(null);
  const draggedBotId = dragged?.kind === "bot" ? dragged.id : null;
  // A section header being dragged, and the line where it would land.
  const [draggedSection, setDraggedSection] = useState<{ slot: string; spaceId: string } | null>(
    null,
  );
  const [sectionDrop, setSectionDrop] = useState<{
    key: string;
    edge: "before" | "after";
  } | null>(null);
  const drawnGroups = sidebarGroups.filter((group) => !group.hidden);

  // Sections and Direct messages sort among themselves; Pinned and Unassigned stay put.
  const slotOf = (group: SidebarGroup) =>
    group.sectionId ?? (group.isBotsZone ? DIRECT_MESSAGES_SLOT : undefined);
  const slotsOf = (spaceId: string) => {
    const space = spaces.find((item) => item.id === spaceId);
    return sectionSlots(
      spaceId === bootstrapMe?.spaceId ? botSections : (space?.botSections ?? []),
      space?.directMessages,
    );
  };
  const sectionDropEdge = (group: SidebarGroup) => {
    const target = slotOf(group);
    if (!draggedSection || !target || draggedSection.spaceId !== group.spaceId) return null;
    const slots = slotsOf(group.spaceId);
    const from = slots.indexOf(draggedSection.slot);
    const to = slots.indexOf(target);
    if (from < 0 || to < 0 || from === to) return null;
    return from < to ? "after" : "before";
  };
  const moveSectionTo = (spaceId: string, source: string, target: string) => {
    const order = moveSection(slotsOf(spaceId), source, target);
    if (order) reorderSections(spaceId, order);
  };

  // A pinned chat stays in Pinned whatever its section, so it is never dragged out of it.
  const dropOutcome = (group: SidebarGroup) =>
    dragged &&
    !dragged.pinned &&
    dragged.groupKey !== group.key &&
    dragged.spaceId === group.spaceId &&
    group.drop
      ? dropTarget(dragged.kind, group.drop)
      : null;

  const sectionOf = (group: SidebarGroup): BotSection | undefined => {
    if (!group.sectionId) return undefined;
    const sections =
      group.spaceId === bootstrapMe?.spaceId
        ? botSections
        : (spaces.find((space) => space.id === group.spaceId)?.botSections ?? []);
    return sections.find((item) => item.id === group.sectionId);
  };

  const openGroupMenu = (
    group: SidebarGroup,
    target: HTMLElement,
    position: ContextMenuPosition,
  ): boolean => {
    const section = sectionOf(group) ?? null;
    const inSpace = (item: SidebarGroup) => item.spaceId === group.spaceId;
    // Hidden, Direct messages come back from a section; hiding needs a section to come back from.
    const directMessages = group.isBotsZone
      ? drawnGroups.some((item) => inSpace(item) && item.sectionId)
        ? "hide"
        : null
      : section && sidebarGroups.some((item) => inSpace(item) && item.hidden)
        ? "show"
        : null;
    if (!section && !directMessages) return false;
    sectionMenuAnchor.current = target;
    setSectionMenu({ section, spaceId: group.spaceId, position, directMessages });
    return true;
  };

  const openChatMenu = (
    item: SidebarGroup["bots"][number],
    target: HTMLElement,
    position: ContextMenuPosition,
  ): boolean => {
    if (item.chat.spaceId !== bootstrapMe?.spaceId) return false;
    botMenuAnchor.current = target;
    setBotMenu({ kind: item.kind, id: item.chat.id, position });
    return true;
  };

  return (
    <>
      {drawnGroups.map((group) => {
        const slot = slotOf(group);
        const sectionEdge = sectionDrop?.key === group.key ? sectionDrop.edge : null;
        const collapsed = Boolean(group.title) && collapsedSidebarSections.has(group.key);
        const section = sectionOf(group);
        const groupBotIds = group.bots.flatMap((item) =>
          item.kind === "bot" ? [item.chat.id] : [],
        );
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: a drop target for mouse drag; Move to is the keyboard path.
          <div
            key={group.key}
            data-sidebar-group={group.key}
            className={`group/sec relative px-0.5 ${
              slot && draggedSection?.slot === slot && draggedSection.spaceId === group.spaceId
                ? "opacity-55"
                : ""
            } ${
              dropGroupKey === group.key
                ? "rounded-row outline outline-2 outline-offset-2 outline-ring"
                : ""
            } ${
              // The line where the section lands sits midway between two sections.
              sectionEdge === "before"
                ? "before:absolute before:inset-x-2 before:top-2.5 before:h-0.5 before:rounded-full before:bg-ring first:before:top-0"
                : sectionEdge === "after"
                  ? "after:absolute after:inset-x-2 after:-bottom-3 after:h-0.5 after:rounded-full after:bg-ring"
                  : ""
            }`}
            onDragOver={(event) => {
              if (draggedSection) {
                const edge = sectionDropEdge(group);
                if (!edge) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setSectionDrop({ key: group.key, edge });
                return;
              }
              if (!dropOutcome(group)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setDropGroupKey(group.key);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setDropGroupKey((current) => (current === group.key ? null : current));
                setSectionDrop((current) => (current?.key === group.key ? null : current));
              }
            }}
            onDrop={(event) => {
              if (draggedSection) {
                if (!slot || !sectionDropEdge(group)) return;
                event.preventDefault();
                moveSectionTo(group.spaceId, draggedSection.slot, slot);
                return;
              }
              const outcome = dropOutcome(group);
              if (!outcome || !dragged) return;
              event.preventDefault();
              void moveChatToSection(dragged.kind, dragged.id, outcome.sectionId).catch(
                () => undefined,
              );
            }}
          >
            {group.title ? (
              <div className="flex items-center pt-5.5 pb-1 group-first/sec:pt-1">
                <button
                  type="button"
                  draggable={!touch && Boolean(slot)}
                  data-section-slot={slot}
                  aria-keyshortcuts={slot ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
                  onDragStart={(event) => {
                    if (!slot) return;
                    setDraggedSection({ slot, spaceId: group.spaceId });
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", group.title ?? "");
                  }}
                  onDragEnd={() => {
                    setDraggedSection(null);
                    setSectionDrop(null);
                  }}
                  onKeyDown={(event) => {
                    if (!slot || !event.altKey) return;
                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                    const sortable = drawnGroups.filter(
                      (item) => item.spaceId === group.spaceId && slotOf(item),
                    );
                    const index = sortable.findIndex((item) => item.key === group.key);
                    const neighbour = sortable[index + (event.key === "ArrowUp" ? -1 : 1)];
                    const target = neighbour && slotOf(neighbour);
                    event.preventDefault();
                    if (target) moveSectionTo(group.spaceId, slot, target);
                  }}
                  className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-row ps-0.5 pe-0.5 py-1.25 text-meta font-semibold text-foreground max-md:touch-callout-none max-md:select-none hover:bg-sidebar-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring ${
                    slot && !touch ? "cursor-grab active:cursor-grabbing" : ""
                  }`}
                  onClick={() => toggleSidebarSection(group.key)}
                  {...longPress((target, point) => openGroupMenu(group, target, point))}
                  aria-expanded={!collapsed}
                  aria-label={collapsed ? t`Expand ${group.title}` : t`Collapse ${group.title}`}
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    {section || group.isBotsZone ? (
                      // A step left of the rows' icons, 8 px before the name.
                      <SectionIcon
                        id={section ? section.icon : BOTS_SECTION_ICON}
                        className="me-0.5"
                      />
                    ) : null}
                    <span className="truncate">{group.title}</span>
                  </span>
                  <ChevronDown
                    size={14}
                    strokeWidth={1.8}
                    className={`text-foreground-subtle transition-transform ${
                      collapsed ? "-rotate-90" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>
              </div>
            ) : null}
            {!collapsed &&
              group.bots.map((item, index) => {
                const isSelected = (row: (typeof group.bots)[number] | undefined) =>
                  row !== undefined &&
                  ((row.kind === "bot" && !inGroup && active?.id === row.chat.id) ||
                    (row.kind === "group" && inGroup && activeGroup?.id === row.chat.id));
                const selected = isSelected(item);
                const previousSelected = isSelected(group.bots[index - 1]);
                // The avatar shows a run only by moving, so its state is spoken after the name.
                const running =
                  item.kind === "bot" &&
                  ACTIVE_RUN_STATUSES.some((status) => status === item.chat.status);
                const tone = chatRowTone({
                  unread: item.chat.unread,
                  muted: item.kind === "group" && item.chat.muted,
                });
                const time = item.chat.updatedAt
                  ? chatRowTime(item.chat.updatedAt, i18n.locale)
                  : "";
                // The server moves only the active space's chats; All spaces lists the others too.
                const movable = !bootstrapMe || item.chat.spaceId === bootstrapMe.spaceId;
                return (
                  <button
                    key={`${item.kind}:${item.chat.id}`}
                    type="button"
                    draggable={!touch && movable}
                    data-roster-bot-id={item.kind === "bot" ? item.chat.id : undefined}
                    aria-keyshortcuts={
                      item.kind === "bot" && movable ? "Alt+ArrowUp Alt+ArrowDown" : undefined
                    }
                    onDragStart={(event) => {
                      setDragged({
                        kind: item.kind,
                        id: item.chat.id,
                        groupKey: group.key,
                        spaceId: item.chat.spaceId,
                        pinned: group.drop?.kind === "pinned",
                      });
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", item.chat.id);
                    }}
                    onDragOver={(event) => {
                      if (
                        item.kind === "bot" &&
                        draggedBotId &&
                        groupBotIds.includes(draggedBotId)
                      ) {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "move";
                      }
                    }}
                    onDrop={(event) => {
                      if (item.kind !== "bot" || !draggedBotId) return;
                      event.preventDefault();
                      reorderRosterBot(draggedBotId, item.chat.id, groupBotIds);
                      setDragged(null);
                    }}
                    onDragEnd={() => {
                      setDragged(null);
                      setDropGroupKey(null);
                    }}
                    onKeyDown={(event) => {
                      if (
                        item.kind !== "bot" ||
                        !movable ||
                        !event.altKey ||
                        (event.key !== "ArrowUp" && event.key !== "ArrowDown")
                      )
                        return;
                      const index = groupBotIds.indexOf(item.chat.id);
                      const target = groupBotIds[index + (event.key === "ArrowUp" ? -1 : 1)];
                      if (!target) return;
                      event.preventDefault();
                      reorderRosterBot(item.chat.id, target, groupBotIds);
                    }}
                    onClick={() => {
                      openSpaceChat(
                        item.chat.spaceId,
                        item.kind === "bot" ? `/app/${item.chat.id}` : `/app/g/${item.chat.id}`,
                      );
                    }}
                    {...longPress((target, point) => openChatMenu(item, target, point))}
                    className={`flex w-full items-center gap-2.5 rounded-row py-1.5 ps-2 pe-2.5 text-start max-md:py-2 max-md:touch-callout-none max-md:select-none ${
                      touch ? "" : "cursor-grab active:cursor-grabbing"
                    } ${index > 0 && !selected && !previousSelected ? "rk-row-rule" : ""} ${
                      selected
                        ? "bg-sidebar-accent max-md:bg-transparent"
                        : dragged?.id === item.chat.id
                          ? ""
                          : "hover:bg-sidebar-accent"
                    }`}
                    style={{
                      opacity: dragged?.id === item.chat.id ? 0.55 : 1,
                    }}
                  >
                    {/* A bot shows its face, a channel its sign; a silenced chat dims either. */}
                    <span
                      className={`grid size-7 shrink-0 place-items-center ${
                        tone === "muted" ? "opacity-55 saturate-35" : ""
                      } ${tone === "new" ? "text-foreground" : "text-foreground-subtle"}`}
                    >
                      {item.kind === "bot" ? (
                        <BotAvatar
                          character={item.chat.avatarCharacter}
                          size={28}
                          status={item.chat.status}
                        />
                      ) : (
                        <Hash size={16} strokeWidth={2.2} aria-hidden="true" />
                      )}
                    </span>
                    <span
                      dir="auto"
                      data-roster-bot-name={item.kind === "bot" ? "" : undefined}
                      // The type token sets a weight that does not inherit, so bold sits on the name.
                      className={`min-w-0 flex-1 truncate text-row-name ${
                        tone === "new"
                          ? "font-bold text-foreground"
                          : tone === "muted"
                            ? "text-foreground-subtle"
                            : "text-foreground"
                      }`}
                    >
                      {item.chat.name}
                      {item.chat.unread ? (
                        <span className="sr-only">
                          <Trans> (unread)</Trans>
                        </span>
                      ) : null}
                    </span>
                    {running ? (
                      <span className="sr-only">, {runStatusLabel(item.chat.status)}</span>
                    ) : null}
                    {time ? (
                      <span
                        className={`shrink-0 text-time tabular-nums ${
                          tone === "new"
                            ? "text-foreground"
                            : tone === "muted"
                              ? "text-foreground-subtle opacity-75"
                              : "text-foreground-subtle"
                        }`}
                      >
                        {time}
                      </span>
                    ) : null}
                  </button>
                );
              })}
          </div>
        );
      })}
    </>
  );
}
