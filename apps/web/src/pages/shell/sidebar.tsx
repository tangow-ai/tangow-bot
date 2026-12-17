import { Trans, useLingui } from "@lingui/react/macro";
import type { Space, SpaceBot } from "@tangow/contracts";
import { Button, Tooltip, TooltipContent, TooltipTrigger, UserAvatar } from "@tangow/ui-web";
import { Plus, SlidersHorizontal } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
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
import { SpaceSwitcher } from "./space-switcher";
import type { UserMenuProps } from "./user-menu";
import { UserMenu } from "./user-menu";

type BotsSidebarProps = SidebarHeaderProps &
  SidebarRosterProps &
  SidebarArchivedProps &
  UserMenuProps & {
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
  } = props;
  const { t } = useLingui();
  // With 2+ spaces the column holds the active one, and the header switches between them.
  const activeSpaceId = props.shownSpaceId;
  const multiSpace = spaces.length > 1;
  const shownGroups = columnGroups(sidebarGroups, multiSpace ? activeSpaceId : undefined);
  const columnEmpty = rosterLoaded && shownGroups.every((group) => group.bots.length === 0);
  const switcher = multiSpace ? (
    <SpaceSwitcher
      spaces={spaces.map((space) => ({
        id: space.id,
        name: space.name,
        canDelete: space.canDelete === true,
        unread: spaceHasUnread(sidebarGroups, space.id),
      }))}
      activeId={activeSpaceId}
      onSelect={onSelectSpace}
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
          {/* At phone width the rail lies over the list's foot: the last rows scroll clear of it. */}
          <div className="rk-scroll flex flex-1 flex-col gap-0.5 overflow-y-auto px-2.5 pt-1 pb-2.5 max-md:rk-fade-foot max-md:pb-28">
            <SidebarRoster {...props} sidebarGroups={shownGroups} />
            {columnEmpty ? (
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
            <SidebarArchived {...props} />
          </div>
        </section>
      </div>
    </aside>
  );
}
