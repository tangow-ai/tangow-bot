import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot, BotSection, Group, Me, Space, ThreadSnapshot } from "@tangow/contracts";
import { BOTS_SECTION_ICON } from "@tangow/contracts";
import { ACTIVE_RUN_STATUSES, dropTarget } from "@tangow/core";
import { BotAvatar, Button, GroupAvatar } from "@tangow/ui-web";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { useState } from "react";
import { SectionIcon } from "../../components/section-icon";
import { useMediaQuery } from "../../lib/use-media-query";
import { userInitials } from "../../lib/user-initials";
import type { ContextMenuPosition } from "../BotContextMenu";
import { runStatusLabel } from "../run-status-label";
import type { SidebarGroup } from "./layout";
import { PHONE_MEDIA } from "./layout";
import { useLongPress } from "./use-long-press";

export type SidebarRosterProps = {
  sidebarGroups: SidebarGroup[];
  collapsedSidebarSections: Set<string>;
  openSpaceChat: (spaceId: string, path: string) => void;
  toggleSidebarSection: (key: string) => void;
  spaceMenuAnchor: RefObject<HTMLElement | null>;
  setSpaceMenu: Dispatch<SetStateAction<{ id: string; position: ContextMenuPosition } | null>>;
  sectionMenuAnchor: RefObject<HTMLElement | null>;
  setSectionMenu: Dispatch<
    SetStateAction<{
      section: BotSection;
      spaceId: string;
      position: ContextMenuPosition;
    } | null>
  >;
  botSections: BotSection[];
  spaces: Space[];
  draggedBotId: string | null;
  setDraggedBotId: Dispatch<SetStateAction<string | null>>;
  reorderRosterBot: (sourceId: string, targetId: string, groupBotIds: string[]) => void;
  moveChatToSection: (kind: "bot" | "group", id: string, sectionId: string | null) => Promise<void>;
  bootstrapMe: Me | null | undefined;
  botMenuAnchor: RefObject<HTMLElement | null>;
  setBotMenu: Dispatch<
    SetStateAction<{ kind: "bot" | "group"; id: string; position: ContextMenuPosition } | null>
  >;
  inGroup: boolean;
  active: Bot | undefined;
  activeGroup: Group | undefined;
  activeSnapshot: Pick<ThreadSnapshot, "groupId" | "groupName" | "members"> | null;
  initials: string;
  userImage: string | null;
};

export function SidebarRoster({
  sidebarGroups,
  collapsedSidebarSections,
  openSpaceChat,
  toggleSidebarSection,
  spaceMenuAnchor,
  setSpaceMenu,
  sectionMenuAnchor,
  setSectionMenu,
  botSections,
  spaces,
  draggedBotId,
  setDraggedBotId,
  reorderRosterBot,
  moveChatToSection,
  bootstrapMe,
  botMenuAnchor,
  setBotMenu,
  inGroup,
  active,
  activeGroup,
  activeSnapshot,
  initials,
  userImage,
}: SidebarRosterProps) {
  const { t } = useLingui();
  const phone = useMediaQuery(PHONE_MEDIA);
  const longPress = useLongPress();
  // The chat being dragged and where it sits, and the group a drop would land in.
  const [dragged, setDragged] = useState<{
    kind: "bot" | "group";
    id: string;
    groupKey: string;
    spaceId: string;
  } | null>(null);
  const [dropGroupKey, setDropGroupKey] = useState<string | null>(null);

  const dropOutcome = (group: SidebarGroup) =>
    dragged && dragged.groupKey !== group.key && dragged.spaceId === group.spaceId && group.drop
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
    if (group.sectionId) {
      // Prefer section rename over delete-space when both apply;
      // the dedicated space-actions button still opens the space menu.
      const section = sectionOf(group);
      if (!section) return false;
      sectionMenuAnchor.current = target;
      setSectionMenu({ section, spaceId: group.spaceId, position });
      return true;
    }
    if (!group.canDeleteSpace) return false;
    spaceMenuAnchor.current = target;
    setSpaceMenu({ id: group.spaceId, position });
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
      {sidebarGroups.map((group) => {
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
            className={
              dropGroupKey === group.key
                ? "rounded-row outline outline-2 outline-offset-[-2px] outline-ring"
                : undefined
            }
            onDragOver={(event) => {
              if (!dropOutcome(group)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setDropGroupKey(group.key);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setDropGroupKey((current) => (current === group.key ? null : current));
              }
            }}
            onDrop={(event) => {
              const outcome = dropOutcome(group);
              if (!outcome || !dragged) return;
              event.preventDefault();
              // The dragged row remounts in its new group, so its dragend never fires.
              setDropGroupKey(null);
              setDragged(null);
              setDraggedBotId(null);
              void moveChatToSection(dragged.kind, dragged.id, outcome.sectionId).catch(
                () => undefined,
              );
            }}
          >
            {group.title ? (
              <div className="flex items-center pt-2">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-row px-2.5 py-1.5 text-label max-md:touch-callout-none max-md:select-none text-muted-foreground hover:bg-sidebar-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
                  onClick={() => {
                    if (group.emptySpaceId) {
                      openSpaceChat(group.emptySpaceId, "/app");
                      return;
                    }
                    toggleSidebarSection(group.key);
                  }}
                  {...longPress((target, point) => openGroupMenu(group, target, point))}
                  aria-expanded={group.emptySpaceId ? undefined : !collapsed}
                  aria-label={
                    group.emptySpaceId
                      ? t`Open ${group.title}`
                      : collapsed
                        ? t`Expand ${group.title}`
                        : t`Collapse ${group.title}`
                  }
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    {section || group.isBotsZone ? (
                      // Centred on the avatars below, 8 px before the name.
                      <SectionIcon
                        id={section ? section.icon : BOTS_SECTION_ICON}
                        className="ms-1 me-0.5"
                      />
                    ) : null}
                    <span className="truncate">{group.title}</span>
                  </span>
                  {group.emptySpaceId ? null : (
                    <ChevronDown
                      size={14}
                      strokeWidth={1.8}
                      className={
                        collapsed ? "-rotate-90 transition-transform" : "transition-transform"
                      }
                      aria-hidden="true"
                    />
                  )}
                </button>
                {group.canDeleteSpace ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t`Actions for ${group.spaceName}`}
                    onClick={(event) => {
                      const rect = event.currentTarget.getBoundingClientRect();
                      spaceMenuAnchor.current = event.currentTarget;
                      setSpaceMenu({
                        id: group.spaceId,
                        position: { x: rect.left, y: rect.bottom },
                      });
                    }}
                  >
                    <MoreHorizontal size={14} aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
            ) : null}
            {!collapsed &&
              group.bots.map((item) => {
                const selected =
                  (item.kind === "bot" && !inGroup && active?.id === item.chat.id) ||
                  (item.kind === "group" && inGroup && activeGroup?.id === item.chat.id);
                const running =
                  item.kind === "bot" &&
                  ACTIVE_RUN_STATUSES.some((status) => status === item.chat.status);
                return (
                  <button
                    key={`${item.kind}:${item.chat.id}`}
                    type="button"
                    draggable={!phone}
                    data-roster-bot-id={item.kind === "bot" ? item.chat.id : undefined}
                    aria-keyshortcuts={
                      item.kind === "bot" ? "Alt+ArrowUp Alt+ArrowDown" : undefined
                    }
                    onDragStart={(event) => {
                      setDragged({
                        kind: item.kind,
                        id: item.chat.id,
                        groupKey: group.key,
                        spaceId: item.chat.spaceId,
                      });
                      event.dataTransfer.effectAllowed = "move";
                      if (item.kind === "bot") setDraggedBotId(item.chat.id);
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
                      setDraggedBotId(null);
                    }}
                    onDragEnd={() => {
                      setDraggedBotId(null);
                      setDragged(null);
                      setDropGroupKey(null);
                    }}
                    onKeyDown={(event) => {
                      if (
                        item.kind !== "bot" ||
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
                    className={`flex w-full items-center gap-2.75 rounded-row px-2.5 py-2.25 text-start max-md:touch-callout-none max-md:select-none md:cursor-grab md:active:cursor-grabbing ${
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
                    {item.kind === "bot" ? (
                      <BotAvatar
                        character={item.chat.avatarCharacter}
                        size={28}
                        status={item.chat.status}
                      />
                    ) : (
                      <GroupAvatar
                        members={
                          item.chat.id === activeSnapshot?.groupId
                            ? (activeSnapshot.members ?? item.chat.members)
                            : item.chat.members
                        }
                        people={item.chat.people
                          .filter((person) => person.userId !== bootstrapMe?.userId)
                          .map((person) => ({
                            initials: userInitials(person.name),
                            image: person.image,
                          }))}
                        size={28}
                        userInitials={initials}
                        userImage={userImage}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          dir="auto"
                          data-roster-bot-name={item.kind === "bot" ? "" : undefined}
                          // The type token sets a weight that does not inherit,
                          // so the selected bump belongs on the name itself.
                          className={`truncate text-row-name ${
                            item.kind === "group" && item.chat.muted
                              ? "text-muted-foreground"
                              : "text-foreground"
                          } ${selected ? "font-medium" : ""}`}
                        >
                          {item.chat.name}
                          {item.chat.unread ? (
                            <span className="sr-only">
                              <Trans> (unread)</Trans>
                            </span>
                          ) : null}
                        </span>
                        {item.chat.unread ? (
                          <span
                            aria-hidden="true"
                            className="size-1.25 shrink-0 rounded-full bg-foreground"
                          />
                        ) : null}
                      </div>
                      <div dir="auto" className="truncate text-row-status text-foreground-subtle">
                        {running
                          ? runStatusLabel(item.chat.status)
                          : item.kind === "bot"
                            ? item.chat.title || item.chat.preview
                            : item.chat.preview ||
                              item.chat.members.map((member) => member.name).join(", ")}
                      </div>
                    </div>
                  </button>
                );
              })}
          </div>
        );
      })}
    </>
  );
}
