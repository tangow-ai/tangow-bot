import { Trans } from "@lingui/react/macro";
import type { Bot, SpaceBot } from "@tangow/contracts";
import { ACTIVE_RUN_STATUSES } from "@tangow/core";
import { BotAvatar } from "@tangow/ui-web";
import { Star } from "lucide-react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { runStatusLabel } from "../ActivityList";
import type { ContextMenuPosition } from "../BotContextMenu";
import { useLongPress } from "./use-long-press";

export type SidebarPinnedProps = {
  /** The bots above every space: the primary bot first, then the pinned bots. */
  pinnedBots: SpaceBot[];
  primaryBotId: string | null;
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

/** The pinned bots, above every space: one as a row, several side by side. */
export function SidebarPinned({
  pinnedBots,
  primaryBotId,
  openSpaceChat,
  inGroup,
  active,
  botMenuAnchor,
  setBotMenu,
}: SidebarPinnedProps) {
  const longPress = useLongPress();
  if (pinnedBots.length === 0) return null;
  const tiles = pinnedBots.length > 1;

  return (
    <div
      data-testid="sidebar-pinned"
      className={
        tiles
          ? `grid gap-0.5 pb-3 ${pinnedBots.length === 2 ? "grid-cols-2" : "grid-cols-3"}`
          : "pb-3"
      }
    >
      {pinnedBots.map((bot) => {
        const primary = bot.id === primaryBotId;
        const selected = !inGroup && active?.id === bot.id;
        const running = ACTIVE_RUN_STATUSES.some((status) => status === bot.status);
        const avatar = (
          <span className="relative flex-none">
            <span
              className="block"
              style={primary ? { maskImage: PRIMARY_CUT, WebkitMaskImage: PRIMARY_CUT } : undefined}
            >
              <BotAvatar
                character={bot.avatarCharacter}
                size={AVATAR}
                status={bot.status}
                live={primary}
              />
            </span>
            {primary ? (
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -bottom-0.5 flex size-5 items-center justify-center rounded-full bg-foreground text-background"
              >
                <Star size={12} strokeWidth={0} fill="currentColor" />
              </span>
            ) : null}
            {tiles && bot.unread ? (
              <span
                aria-hidden="true"
                className="absolute -end-1 top-0.5 size-1.25 rounded-full bg-foreground"
              />
            ) : null}
          </span>
        );
        const srState = (
          <>
            {primary ? (
              <span className="sr-only">
                <Trans> (primary)</Trans>
              </span>
            ) : null}
            {bot.unread ? (
              <span className="sr-only">
                <Trans> (unread)</Trans>
              </span>
            ) : null}
          </>
        );
        return (
          <button
            key={bot.id}
            type="button"
            data-testid="sidebar-pinned-bot"
            data-primary={primary || undefined}
            onClick={() => openSpaceChat(bot.spaceId, `/app/${bot.id}`)}
            {...longPress((target, point) => {
              botMenuAnchor.current = target;
              setBotMenu({ kind: "bot", id: bot.id, position: point });
              return true;
            })}
            className={`rounded-row max-md:touch-callout-none max-md:select-none ${
              tiles
                ? "flex min-w-0 flex-col items-center gap-1.5 px-1 pt-2.5 pb-2"
                : "flex w-full items-center gap-3.5 px-2.5 py-3 text-start"
            } ${selected ? "bg-sidebar-accent max-md:bg-transparent" : "hover:bg-sidebar-accent"}`}
          >
            {avatar}
            {tiles ? (
              <span dir="auto" className="max-w-full truncate text-time text-foreground">
                {bot.name}
                {srState}
              </span>
            ) : (
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span dir="auto" className="truncate text-title text-foreground">
                    {bot.name}
                    {srState}
                  </span>
                  {bot.unread ? (
                    <span
                      aria-hidden="true"
                      className="size-1.25 shrink-0 rounded-full bg-foreground"
                    />
                  ) : null}
                </div>
                <div dir="auto" className="truncate text-row-status text-foreground-subtle">
                  {running ? runStatusLabel(bot.status) : bot.title || bot.preview}
                </div>
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
}
