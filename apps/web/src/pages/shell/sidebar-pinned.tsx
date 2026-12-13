import { Trans } from "@lingui/react/macro";
import type { Bot, SpaceBot } from "@tangow/contracts";
import { ACTIVE_RUN_STATUSES } from "@tangow/core";
import { BotAvatar } from "@tangow/ui-web";
import { Star } from "lucide-react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { ContextMenuPosition } from "../BotContextMenu";
import { runStatusLabel } from "../run-status-label";
import { useLongPress } from "./use-long-press";

export type SidebarPinnedProps = {
  /** The primary bot, pinned above every space. */
  primaryBot: SpaceBot | undefined;
  openSpaceChat: (spaceId: string, path: string) => void;
  inGroup: boolean;
  active: Bot | undefined;
  botMenuAnchor: RefObject<HTMLElement | null>;
  setBotMenu: Dispatch<
    SetStateAction<{ kind: "bot" | "group"; id: string; position: ContextMenuPosition } | null>
  >;
};

const AVATAR = 48;
// The star sits on the avatar's bottom-right corner and is cut out of it, so it stays
// crisp on the glass, on hover and on the selected row alike.
const PRIMARY_CUT = "radial-gradient(circle at 40px 40px, transparent 12.5px, #000 13px)";

/** The primary bot, above every space. */
export function SidebarPinned({
  primaryBot: bot,
  openSpaceChat,
  inGroup,
  active,
  botMenuAnchor,
  setBotMenu,
}: SidebarPinnedProps) {
  const longPress = useLongPress();
  if (!bot) return null;
  const selected = !inGroup && active?.id === bot.id;
  const running = ACTIVE_RUN_STATUSES.some((status) => status === bot.status);

  return (
    <div data-testid="sidebar-pinned" className="pb-3">
      <button
        type="button"
        data-testid="sidebar-pinned-bot"
        data-primary
        onClick={() => openSpaceChat(bot.spaceId, `/app/${bot.id}`)}
        {...longPress((target, point) => {
          botMenuAnchor.current = target;
          setBotMenu({ kind: "bot", id: bot.id, position: point });
          return true;
        })}
        className={`rounded-row max-md:touch-callout-none max-md:select-none flex w-full items-center gap-3.5 px-2.5 py-3 text-start ${
          selected ? "bg-sidebar-accent max-md:bg-transparent" : "hover:bg-sidebar-accent"
        }`}
      >
        <span className="relative flex-none">
          <span className="block" style={{ maskImage: PRIMARY_CUT, WebkitMaskImage: PRIMARY_CUT }}>
            <BotAvatar character={bot.avatarCharacter} size={AVATAR} status={bot.status} live />
          </span>
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -bottom-0.5 flex size-5 items-center justify-center rounded-full bg-foreground text-background"
          >
            <Star size={12} strokeWidth={0} fill="currentColor" />
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span dir="auto" className="truncate text-title text-foreground">
              {bot.name}
              <span className="sr-only">
                <Trans> (primary)</Trans>
              </span>
              {bot.unread ? (
                <span className="sr-only">
                  <Trans> (unread)</Trans>
                </span>
              ) : null}
            </span>
            {bot.unread ? (
              <span aria-hidden="true" className="size-1.25 shrink-0 rounded-full bg-foreground" />
            ) : null}
          </div>
          <div dir="auto" className="truncate text-row-status text-foreground-subtle">
            {running ? runStatusLabel(bot.status) : bot.title || bot.preview}
          </div>
        </div>
      </button>
    </div>
  );
}
