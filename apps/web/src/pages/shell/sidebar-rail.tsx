import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type { SpaceBot } from "@tangow/contracts";
import { motion, sizes, springEasing } from "@tangow/ui-tokens";
import { BotAvatar, Button, Kbd, Tooltip, TooltipContent, TooltipTrigger } from "@tangow/ui-web";
import { House, Inbox, Library, Search } from "lucide-react";
import type { Dispatch, KeyboardEvent, ReactNode, RefObject, SetStateAction } from "react";
import { useRef } from "react";
import { desktopBridge } from "../../lib/desktop";
import type { ContextMenuPosition } from "../BotContextMenu";
import { commandModifierKey } from "./command-palette-hotkey";
import type { RailCommand, RailTab } from "./rail-state";
import { useLongPress } from "./use-long-press";

/** What the rail shows and where its clicks go, worked out by the shell. */
export type RailState = {
  tab: RailTab;
  /** The tab the thumb sits under; none while the rail marks the primary bot. */
  thumb: RailTab | null;
  /** The primary bot's thread is open: its avatar wears the ring. */
  primaryOpen: boolean;
  homeDot: boolean;
  /** Cards waiting in Your turn: its tab wears a dot while any wait. */
  yourTurnCount: number;
  onCommand: (command: RailCommand) => void;
};

const TABS: RailTab[] = ["home", "your-turn", "library"];

const TAB_ICONS = { home: House, "your-turn": Inbox, library: Library };

function TabIcon({ id, size }: { id: RailTab; size: number }) {
  const Icon = TAB_ICONS[id];
  return <Icon size={size} strokeWidth={1.8} aria-hidden="true" />;
}

function Dot({ unread = true }: { unread?: boolean }) {
  return (
    <>
      <span
        aria-hidden="true"
        data-testid="rail-dot"
        className="absolute end-1 top-1 size-1.25 rounded-full bg-foreground"
      />
      {unread ? (
        <span className="sr-only">
          <Trans> (unread)</Trans>
        </span>
      ) : null}
    </>
  );
}

/**
 * The iPhone's tab bar turned a quarter: the primary bot, Home, Your turn and the Library, Search,
 * then Customize and the account. At phone width the same rail lies along the bottom of the list.
 */
export function SidebarRail({
  orientation,
  tab,
  thumb,
  primaryOpen,
  homeDot,
  yourTurnCount,
  onCommand,
  primaryBot,
  primaryReserved,
  openSearch,
  botMenuAnchor,
  setBotMenu,
  className = "",
  children,
}: RailState & {
  orientation: "vertical" | "horizontal";
  primaryBot: SpaceBot | undefined;
  /** The primary bot is known but not loaded yet: its place stays, so the tabs never jump. */
  primaryReserved: boolean;
  openSearch: () => void;
  botMenuAnchor: RefObject<HTMLElement | null>;
  setBotMenu: Dispatch<
    SetStateAction<{ kind: "bot" | "group"; id: string; position: ContextMenuPosition } | null>
  >;
  className?: string;
  /** Below the tabs, at the rail's foot: Customize and the account. */
  children?: ReactNode;
}) {
  const { t } = useLingui();
  const longPress = useLongPress();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const vertical = orientation === "vertical";
  const side = vertical ? "inline-end" : "top";
  // At phone width the tabs share the capsule's width, at the iPhone bar's height.
  const tabSize = vertical ? "size-rail-tab" : "h-full flex-1";
  const iconSize = vertical ? 18 : 24;
  const modKey = commandModifierKey();
  // The browser keeps ⌘1–3 and ⌘J for itself; the desktop app hands them to the rail.
  const appShortcuts = Boolean(desktopBridge());
  const label = { home: t`Home`, "your-turn": t`Your turn`, library: t`Library` };
  // The thumb's place under each tab, a tab's height apart.
  const thumbAt: Record<RailTab, string> = {
    home: "",
    "your-turn": vertical ? "translate-y-full" : "translate-x-full rtl:-translate-x-full",
    library: vertical ? "translate-y-[200%]" : "translate-x-[200%] rtl:-translate-x-[200%]",
  };
  // The tab's name counts what waits, where Home's dot only says unread.
  const tabName = {
    ...label,
    "your-turn":
      yourTurnCount > 0
        ? t`Your turn, ${plural(yourTurnCount, { one: "# waiting", other: "# waiting" })}`
        : label["your-turn"],
  };

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const keys: Record<string, number> = vertical
      ? { ArrowUp: index - 1, ArrowDown: index + 1 }
      : { ArrowLeft: index - 1, ArrowRight: index + 1 };
    const next = event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : keys[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const target = TABS[(next + TABS.length) % TABS.length] ?? "home";
    tabs.current[TABS.indexOf(target)]?.focus();
    if (target !== tab) onCommand(target);
  }

  return (
    <nav
      aria-label={t`Navigation`}
      data-testid="sidebar-rail"
      className={`flex shrink-0 gap-2 ${vertical ? "flex-col items-center pb-3" : "items-end"} ${className}`}
    >
      {primaryBot ? (
        // At phone width the avatar rides in its own glass disc beside the capsule, as on iPhone.
        <div
          className={
            vertical ? "mb-0.5" : "rk-glass-control grid size-tab-bar shrink-0 rounded-full"
          }
        >
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  data-testid="sidebar-pinned-bot"
                  data-primary
                  aria-label={
                    primaryBot.unread ? `${primaryBot.name}${t` (unread)`}` : primaryBot.name
                  }
                  aria-current={primaryOpen ? "page" : undefined}
                  onClick={() => onCommand("primary")}
                  {...longPress((target, point) => {
                    botMenuAnchor.current = target;
                    setBotMenu({ kind: "bot", id: primaryBot.id, position: point });
                    return true;
                  })}
                  className={`app-no-drag max-md:touch-callout-none relative grid shrink-0 ${vertical ? "size-rail-avatar" : "size-full"} place-items-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${
                    primaryOpen ? "ring-selected ring-foreground" : ""
                  }`}
                />
              }
            >
              <BotAvatar
                character={primaryBot.avatarCharacter}
                // On the rail the face is as wide as a tab.
                size={vertical ? sizes.railTab : sizes.tabBarAvatar}
                status={primaryBot.status}
                live
              />
              {primaryBot.unread ? <Dot /> : null}
            </TooltipTrigger>
            <TooltipContent side={side}>
              {primaryBot.name}
              {appShortcuts ? <Kbd>{modKey}J</Kbd> : null}
            </TooltipContent>
          </Tooltip>
        </div>
      ) : primaryReserved ? (
        <span
          aria-hidden="true"
          className={`shrink-0 ${vertical ? "mb-0.5 size-rail-avatar" : "size-tab-bar"}`}
        />
      ) : null}

      {/* A filled track on the rail's glass; at phone width, over the list, a glass capsule as
          wide as the screen allows, as on iPhone. */}
      <div
        className={`flex rounded-full ${
          vertical
            ? "flex-col bg-muted p-0.5"
            : "rk-glass-control h-tab-bar flex-1 p-tab-bar-padding"
        }`}
      >
        <div
          role="tablist"
          aria-orientation={orientation}
          className={`relative flex ${vertical ? "flex-col" : "flex-3"}`}
        >
          {thumb ? (
            <span
              aria-hidden="true"
              data-testid="rail-thumb"
              className={`absolute start-0 top-0 rounded-full ${vertical ? "size-rail-tab" : "h-full w-1/3"} bg-surface shadow-row transition-transform dark:bg-sidebar-accent motion-reduce:transition-none ${
                thumbAt[thumb]
              }`}
              style={{
                transitionDuration: `${motion.flight}ms`,
                transitionTimingFunction: springEasing,
              }}
            />
          ) : null}
          {TABS.map((id, index) => (
            <Tooltip key={id}>
              <TooltipTrigger
                render={
                  <button
                    ref={(node) => {
                      tabs.current[index] = node;
                    }}
                    type="button"
                    role="tab"
                    id={`rail-tab-${id}`}
                    data-testid={`rail-tab-${id}`}
                    aria-selected={tab === id}
                    // Only the chosen tab's panel is on screen.
                    aria-controls={
                      tab === id
                        ? { home: "sidebar-column", "your-turn": "your-turn", library: "library" }[
                            id
                          ]
                        : undefined
                    }
                    tabIndex={tab === id ? 0 : -1}
                    onClick={() => onCommand(id)}
                    onKeyDown={(event) => onTabKey(event, index)}
                    className={`app-no-drag rk-press-round relative grid ${tabSize} place-items-center rounded-full text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset`}
                  />
                }
              >
                <TabIcon id={id} size={iconSize} />
                <span className="sr-only">{tabName[id]}</span>
                {(id === "home" ? homeDot : yourTurnCount > 0) ? (
                  <Dot unread={id === "home"} />
                ) : null}
              </TooltipTrigger>
              <TooltipContent side={side}>
                {label[id]}
                {appShortcuts ? (
                  <Kbd>
                    {modKey}
                    {index + 1}
                  </Kbd>
                ) : null}
                {id === "home" && vertical ? <Kbd>{modKey === "⌘" ? "⌃⌘S" : "Ctrl⇧S"}</Kbd> : null}
              </TooltipContent>
            </Tooltip>
          ))}
        </div>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="roundIcon"
                size="roundIcon"
                className={`app-no-drag text-foreground ${tabSize}`}
                aria-label={t`Search`}
                aria-keyshortcuts={modKey === "⌘" ? "Meta+K" : "Control+K"}
                data-testid="sidebar-search"
                onClick={openSearch}
              />
            }
          >
            <Search
              size={iconSize}
              strokeWidth={1.8}
              aria-hidden="true"
              // The button sizes an icon without a size class: at phone width it matches the tabs'.
              className={vertical ? undefined : "size-6"}
            />
          </TooltipTrigger>
          <TooltipContent side={side}>
            {t`Search`}
            <Kbd>{modKey}K</Kbd>
          </TooltipContent>
        </Tooltip>
      </div>

      {children ? <div className="mt-auto flex flex-col items-center gap-2">{children}</div> : null}
    </nav>
  );
}
