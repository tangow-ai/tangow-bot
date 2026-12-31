import { Trans, useLingui } from "@lingui/react/macro";
import type { Space, SpaceBot } from "@tangow/contracts";
import { Button, Tooltip, TooltipContent, TooltipTrigger, UserAvatar } from "@tangow/ui-web";
import { ChevronDown, Plus, SlidersHorizontal } from "lucide-react";
import type { ComponentProps, Dispatch, SetStateAction } from "react";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { desktopBridge } from "../../lib/desktop";
import { useMediaQuery } from "../../lib/use-media-query";
import { WindowChrome } from "../WindowChrome";
import type { SidebarArchivedProps } from "./sidebar-footer";
import { SidebarArchived } from "./sidebar-footer";
import type { SidebarHeaderProps } from "./sidebar-header";
import { SidebarHeader } from "./sidebar-header";
import type { RailState } from "./sidebar-rail";
import { SidebarRail } from "./sidebar-rail";
import type { SidebarRosterProps } from "./sidebar-roster";
import { SidebarRoster } from "./sidebar-roster";
import { columnGroups, spaceHasUnread } from "./space-column";
import { SpacePager } from "./space-pager";
import { ALL_SPACES, SpaceSwitcher } from "./space-switcher";
import type { NearPage } from "./use-page-swipe";
import { createNearPage } from "./use-page-swipe";
import type { UserMenuProps } from "./user-menu";
import { UserMenu } from "./user-menu";

type BotsSidebarProps = SidebarHeaderProps &
  SidebarRosterProps &
  SidebarArchivedProps &
  UserMenuProps & {
    allSpaces: boolean;
    setAllSpacesPref: (all: boolean) => void;
    botsSidebarCollapsed: boolean;
    mobileSidebarOpen: boolean;
    primaryBot: SpaceBot | undefined;
    rail: RailState;
    rosterLoaded: boolean;
    /** The space the column holds: the one being switched to, before its lists arrive. */
    shownSpaceId: string;
    onSelectSpace: (spaceId: string) => void;
    setDeleteSpaceTarget: Dispatch<SetStateAction<Space | null>>;
    openSearch: () => void;
    setCustomizeOpen: Dispatch<SetStateAction<boolean>>;
    userName: string;
  };

export function BotsSidebar(props: BotsSidebarProps) {
  const {
    botsSidebarCollapsed,
    mobileSidebarOpen,
    primaryBot,
    rail,
    bootstrapMe,
    setCustomizeOpen,
    initials,
    userImage,
    userName,
    spaces,
    sidebarGroups,
    rosterLoaded,
    onSelectSpace,
    setDeleteSpaceTarget,
    setNewSpaceOpen,
    setPanel,
    allSpaces,
    setAllSpacesPref,
    collapsedSidebarSections,
    toggleSidebarSection,
  } = props;
  const { t } = useLingui();
  // With 2+ spaces the column holds the active one, and the header switches between them.
  const activeSpaceId = props.shownSpaceId;
  const multiSpace = spaces.length > 1;
  // "All spaces" lists every space in turn, each under its name, folded with a click on it.
  const everySpace = allSpaces && multiSpace;
  const restId = everySpace ? ALL_SPACES : activeSpaceId;
  // A sideways swipe walks the spaces, then All spaces, then the first again, as on the iPhone.
  // The header follows it at once; the space itself switches when the page lands.
  const [nearPage] = useState(createNearPage);
  const pages = multiSpace ? [...spaces.map((space) => space.id), ALL_SPACES] : [restId];
  const foldKey = (spaceId: string) => `space:${spaceId}`;
  // The space whose chats run under the top of the list, named over its faded edge.
  const [stuckSpaceId, setStuckSpaceId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Read from the layout after every render too, so a fold or a return to this view never
  // leaves a stale name over the list.
  const syncStuckSpace = () => {
    const list = listRef.current;
    setStuckSpaceId(list ? stuckSpaceIn(list) : null);
  };
  useLayoutEffect(syncStuckSpace);
  const stuckSpace = spaces.find((space) => space.id === stuckSpaceId);
  const spaceTitle = (space: Space, folded: boolean, overlay: boolean) => {
    const unread = folded && spaceHasUnread(sidebarGroups, space.id);
    return (
      <button
        type="button"
        aria-expanded={!folded}
        // Over the list the name only stands in for the one in it, which screen readers keep.
        aria-hidden={overlay || undefined}
        tabIndex={overlay ? -1 : undefined}
        onClick={() => toggleSidebarSection(foldKey(space.id))}
        className={`flex items-center gap-2 rounded-row ps-1 pe-1 pt-1.5 pb-0.5 text-start text-question font-medium text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${
          overlay ? "absolute inset-x-2.5 top-1 max-md:inset-x-3" : "w-full"
        }`}
      >
        <span className="min-w-0 truncate">{space.name}</span>
        {/* Where Mail marks a mailbox's unread mail: at the end, before the chevron. */}
        <span className="ms-auto flex shrink-0 items-center gap-2">
          {unread ? (
            <>
              <span className="sr-only">{t` (unread)`}</span>
              <span aria-hidden="true" className="size-1.25 rounded-full bg-foreground" />
            </>
          ) : null}
          <ChevronDown
            size={14}
            strokeWidth={1.8}
            aria-hidden="true"
            className={`text-foreground-subtle transition-transform ${folded ? "-rotate-90" : ""}`}
          />
        </span>
      </button>
    );
  };
  const selectSpaceView = (id: string) => {
    setAllSpacesPref(id === ALL_SPACES);
    if (id !== ALL_SPACES) onSelectSpace(id);
  };
  const switcher = multiSpace ? (
    <SwipedSpaceSwitcher
      near={nearPage}
      spaces={spaces.map((space) => ({
        id: space.id,
        name: space.name,
        canDelete: space.canDelete === true,
        unread: spaceHasUnread(sidebarGroups, space.id),
      }))}
      activeId={restId}
      onSelect={selectSpaceView}
      onNew={() => setNewSpaceOpen(true)}
      onDelete={(id) => setDeleteSpaceTarget(spaces.find((space) => space.id === id) ?? null)}
    />
  ) : null;
  // Below `md` the sidebar is the bot list's own page, on the page background.
  const desktopWidth = useMediaQuery("(min-width: 768px)");
  const desktop = Boolean(desktopBridge());
  // Only the column hides, behind its preference or another tab's page; the rail stays.
  const columnHidden = desktopWidth && (botsSidebarCollapsed || rail.tab !== "home");
  const account = (onCustomize?: () => void) => (
    <UserMenu
      {...props}
      onCustomize={onCustomize}
      side={desktopWidth ? "top" : "bottom"}
      label={userName}
      className="app-no-drag grid size-rail-account shrink-0 place-items-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <UserAvatar
        initials={initials}
        image={userImage}
        // A quiet disc, as light as the rail around it: the account is reached, not featured.
        className="size-rail-account bg-secondary text-label text-secondary-foreground"
      />
    </UserMenu>
  );
  return (
    // The sidebar floats 8 from the window's edges, over the ambient light. At phone width it
    // is the bot list's own page, full screen.
    <aside
      data-testid="bots-sidebar"
      data-collapsed={columnHidden ? "true" : "false"}
      className={`absolute inset-0 z-40 flex shrink-0 flex-col md:relative md:inset-auto md:z-auto md:p-2 ${
        mobileSidebarOpen ? "" : "max-md:hidden"
      }`}
    >
      <div aria-hidden="true" className="app-drag absolute inset-x-0 top-0 h-2" />
      <div
        data-testid="bots-sidebar-pane"
        // Beside a hidden column the desktop app's pane widens to hold the window controls; the
        // rail keeps its place at the start, so its icons never move.
        className={`relative flex min-h-0 flex-1 overflow-hidden md:rounded-pane ${
          desktop && columnHidden ? "min-w-rail-chrome" : ""
        } ${
          desktopWidth
            ? "rk-glass-chrome"
            : // The list sits on the page background, which Safari paints its bars in.
              "bg-background"
        }`}
      >
        {desktop && desktopWidth ? (
          // The window controls, in a row across the rail and the column alike.
          <div className="app-drag pointer-events-none absolute inset-x-0 top-0 z-10 flex h-11.5 items-center ps-4.5 *:pointer-events-auto">
            <WindowChrome />
          </div>
        ) : null}
        {desktopWidth ? (
          <SidebarRail
            {...rail}
            {...props}
            orientation="vertical"
            primaryReserved={Boolean(bootstrapMe?.primaryBotId) && !primaryBot}
            className={`w-rail ${desktop ? "pt-13" : "pt-3.5"}`}
          >
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="roundIcon"
                    size="roundIcon"
                    className="app-no-drag size-rail-tab text-foreground"
                    aria-label={t`Customize`}
                    data-testid="open-customize"
                    onClick={() => setCustomizeOpen(true)}
                  />
                }
              >
                <SlidersHorizontal size={18} strokeWidth={1.8} aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent side="inline-end">
                <Trans>Customize</Trans>
              </TooltipContent>
            </Tooltip>
            {account()}
          </SidebarRail>
        ) : null}
        <section
          id="sidebar-column"
          role="tabpanel"
          aria-labelledby={desktopWidth ? "rail-tab-home" : undefined}
          data-testid="sidebar-column"
          inert={columnHidden || undefined}
          className={`md:rk-hairline-start flex min-w-0 flex-1 flex-col md:w-sidebar-pane md:flex-none ${desktop ? "md:before:top-11.5" : ""} ${columnHidden ? "hidden" : ""}`}
        >
          <SidebarHeader
            {...props}
            center={switcher}
            // At phone width the desktop app's window controls come before the account.
            leading={
              desktopWidth ? null : (
                <>
                  {desktop ? <WindowChrome /> : null}
                  {account(() => setCustomizeOpen(true))}
                </>
              )
            }
          />
          <div aria-hidden="true" className="rk-voice-row shrink-0 md:hidden" />
          {/* At phone width the rail lies over the list's foot: the last rows scroll clear of it.
              The list's titles sit 16 from the screen's edge, as content does on every page. */}
          <SpacePager pages={pages} activeId={restId} near={nearPage} onSettle={selectSpaceView}>
            {(pageId) => {
              const everyPage = pageId === ALL_SPACES;
              const pageGroups =
                everyPage || !multiSpace ? sidebarGroups : columnGroups(sidebarGroups, pageId);
              const pageEmpty = rosterLoaded && pageGroups.every((group) => !group.bots.length);
              return (
                <>
                  {everyPage && stuckSpace ? (
                    <div className="relative z-10 h-0">
                      {spaceTitle(
                        stuckSpace,
                        collapsedSidebarSections.has(foldKey(stuckSpace.id)),
                        true,
                      )}
                    </div>
                  ) : null}
                  <div
                    ref={everyPage ? listRef : undefined}
                    onScroll={everyPage ? syncStuckSpace : undefined}
                    data-stuck={everyPage && stuckSpace ? "" : undefined}
                    className="rk-space-list rk-scroll flex flex-1 touch-pan-y touch-pinch-zoom flex-col gap-0.5 overflow-y-auto px-2.5 pt-1 pb-2.5 max-md:px-3"
                  >
                    {everyPage ? (
                      spaces.map((space, index) => {
                        const folded = collapsedSidebarSections.has(foldKey(space.id));
                        const previous = spaces[index - 1];
                        return (
                          <div
                            key={space.id}
                            data-space-block={space.id}
                            // A folded space sits one row under the last; an open one leaves more room than a section does.
                            className={
                              !previous
                                ? ""
                                : collapsedSidebarSections.has(foldKey(previous.id))
                                  ? "mt-2"
                                  : "mt-11"
                            }
                          >
                            {spaceTitle(space, folded, false)}
                            {folded ? null : (
                              <div className="mt-1">
                                <SidebarRoster
                                  {...props}
                                  sidebarGroups={columnGroups(sidebarGroups, space.id)}
                                />
                              </div>
                            )}
                          </div>
                        );
                      })
                    ) : (
                      <SidebarRoster {...props} sidebarGroups={pageGroups} />
                    )}
                    {pageEmpty ? (
                      <button
                        type="button"
                        data-testid="column-create-bot"
                        onClick={() => setPanel("create")}
                        className="flex w-full items-center gap-2.75 rounded-row px-2.5 py-2.25 text-start text-row-name text-foreground hover:bg-sidebar-accent"
                      >
                        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-secondary text-secondary-foreground">
                          <Plus size={16} strokeWidth={1.8} aria-hidden="true" />
                        </span>
                        <Trans>Create new Bot</Trans>
                      </button>
                    ) : null}
                    {/* Archived chats are loaded for the active space only. */}
                    {pageId === restId ? <SidebarArchived {...props} /> : null}
                  </div>
                </>
              );
            }}
          </SpacePager>
        </section>
      </div>
    </aside>
  );
}

/** The switcher, on the page a swipe is nearest to while it runs. */
function SwipedSpaceSwitcher({
  near,
  activeId,
  ...props
}: ComponentProps<typeof SpaceSwitcher> & { near: NearPage }) {
  const nearId = useSyncExternalStore(near.subscribe, near.get);
  return <SpaceSwitcher {...props} activeId={nearId ?? activeId} />;
}

/** The space whose block runs under the top of the scrolled list, if any. */
function stuckSpaceIn(list: HTMLElement): string | null {
  if (list.scrollTop <= 2) return null;
  let stuck: string | null = null;
  for (const block of list.querySelectorAll<HTMLElement>("[data-space-block]")) {
    if (block.offsetTop - list.offsetTop <= list.scrollTop + 4) {
      stuck = block.dataset.spaceBlock ?? null;
    }
  }
  return stuck;
}
