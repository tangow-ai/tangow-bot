import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot, Group } from "@tangow/contracts";
import {
  BotAvatar,
  Button,
  GroupAvatar,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  UserAvatar,
} from "@tangow/ui-web";
import {
  ArchiveRestore,
  DoorOpen,
  Gauge,
  LogOut,
  Settings,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { authClient } from "../../lib/auth";
import { clearSpaceSelection, rpc } from "../../lib/rpc";
import type { SettingsSection } from "../settings-sections";

export type SidebarArchivedProps = {
  archivedBots: Bot[];
  archivedGroups: Group[];
  archivedOpen: boolean;
  setArchivedOpen: Dispatch<SetStateAction<boolean>>;
  refreshBots: (includeArchived?: boolean, replaceBotOrder?: boolean) => Promise<void>;
  setDeleteTarget: Dispatch<SetStateAction<Bot | null>>;
  /** Opens an archived bot's page, read-only. */
  onOpenArchivedBot: (botId: string) => void;
  onRestoreBot: (botId: string) => void;
  setDeleteGroupTarget: Dispatch<SetStateAction<Group | null>>;
  setLeaveGroupTarget: Dispatch<SetStateAction<Group | null>>;
  initials: string;
  userImage: string | null;
};

export function SidebarArchived({
  archivedBots,
  archivedGroups,
  archivedOpen,
  setArchivedOpen,
  refreshBots,
  setDeleteTarget,
  onOpenArchivedBot,
  onRestoreBot,
  setDeleteGroupTarget,
  setLeaveGroupTarget,
  initials,
  userImage,
}: SidebarArchivedProps) {
  const { t } = useLingui();
  if (archivedBots.length + archivedGroups.length === 0) return null;
  return (
    <div className="mt-2 border-t border-border pt-2">
      <button
        type="button"
        aria-expanded={archivedOpen}
        onClick={() => setArchivedOpen((open) => !open)}
        className="flex w-full items-center justify-between rounded-row px-2.5 py-2 text-reasoning text-muted-foreground hover:bg-sidebar-accent"
      >
        <span>
          <Trans>Archived</Trans>
        </span>
        <span>{archivedBots.length + archivedGroups.length}</span>
      </button>
      {archivedOpen ? (
        <>
          {archivedBots.map((bot) => (
            <div key={bot.id} className="flex items-center gap-2 rounded-row px-2.5 py-2">
              <button
                type="button"
                data-testid="archived-bot-open"
                onClick={() => {
                  onOpenArchivedBot(bot.id);
                }}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-chip text-start outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <BotAvatar character={bot.avatarCharacter} size={28} status={bot.status} />
                <span
                  className="min-w-0 flex-1 line-clamp-2 break-words text-capsule text-foreground/75 hover:text-foreground"
                  dir="auto"
                >
                  {bot.name}
                </span>
              </button>
              <ArchivedAction
                label={t`Restore ${bot.name}`}
                tip={t`Restore`}
                icon={<ArchiveRestore />}
                onClick={() => onRestoreBot(bot.id)}
              />
              <ArchivedAction
                label={t`Delete ${bot.name}`}
                tip={t`Delete`}
                icon={<Trash2 />}
                destructive
                onClick={() => setDeleteTarget(bot)}
              />
            </div>
          ))}
          {archivedGroups.map((group) => (
            <div key={group.id} className="flex items-center gap-2 rounded-row px-2.5 py-2">
              <GroupAvatar
                members={group.members}
                size={28}
                userInitials={initials}
                userImage={userImage}
              />
              <span
                className="min-w-0 flex-1 line-clamp-2 break-words text-capsule text-foreground/75"
                dir="auto"
              >
                {group.name}
              </span>
              {group.canManage ? (
                <>
                  <ArchivedAction
                    label={t`Restore ${group.name}`}
                    tip={t`Restore`}
                    icon={<ArchiveRestore />}
                    onClick={() =>
                      void rpc.groups.restore({ groupId: group.id }).then(() => refreshBots(true))
                    }
                  />
                  <ArchivedAction
                    label={t`Delete ${group.name}`}
                    tip={t`Delete`}
                    icon={<Trash2 />}
                    destructive
                    onClick={() => setDeleteGroupTarget(group)}
                  />
                </>
              ) : (
                <ArchivedAction
                  label={t`Leave ${group.name}`}
                  tip={t`Leave`}
                  icon={<DoorOpen />}
                  destructive
                  onClick={() => setLeaveGroupTarget(group)}
                />
              )}
            </div>
          ))}
        </>
      ) : null}
    </div>
  );
}

/** An archived row's action: an icon, so the name keeps the row's width, named by its tooltip. */
function ArchivedAction({
  label,
  tip,
  icon,
  destructive,
  onClick,
}: {
  label: string;
  tip: string;
  icon: ReactNode;
  destructive?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="roundIcon"
            size="roundIconSm"
            aria-label={label}
            className={destructive ? "text-destructive hover:text-destructive" : undefined}
            onClick={onClick}
          />
        }
      >
        {icon}
      </TooltipTrigger>
      <TooltipContent side="top">{tip}</TooltipContent>
    </Tooltip>
  );
}

export type SidebarFooterProps = {
  setCustomizeOpen: Dispatch<SetStateAction<boolean>>;
  menuOpen: boolean;
  setMenuOpen: Dispatch<SetStateAction<boolean>>;
  initials: string;
  userImage: string | null;
  userName: string;
  openSettings: (section?: SettingsSection) => void;
  navigate: (path: string) => void;
};

export function SidebarFooter({
  setCustomizeOpen,
  menuOpen,
  setMenuOpen,
  initials,
  userImage,
  userName,
  openSettings,
  navigate,
}: SidebarFooterProps) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-0.5 px-2.5 pb-2.5">
      <button
        type="button"
        data-testid="open-customize"
        onClick={() => setCustomizeOpen(true)}
        className="flex min-w-0 items-center gap-2.75 rounded-row px-2.5 py-2.25 hover:bg-sidebar-accent"
      >
        <SlidersHorizontal
          size={16}
          strokeWidth={1.7}
          aria-hidden="true"
          className="shrink-0 text-muted-foreground"
        />
        <span className="truncate text-meta text-foreground">
          <Trans>Customize</Trans>
        </span>
      </button>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger
          data-testid="user-menu-trigger"
          className="flex min-w-0 items-center gap-2.75 rounded-row px-2.5 py-2.25 hover:bg-sidebar-accent"
        >
          <UserAvatar initials={initials} image={userImage} className="size-6 text-label" />
          <span className="truncate text-meta text-foreground">{userName}</span>
        </PopoverTrigger>
        {menuOpen ? (
          <PopoverContent
            side="top"
            align="start"
            className="w-56 gap-0 p-1 data-closed:animate-none"
          >
            <Button
              variant="ghost"
              className="w-full justify-start font-normal"
              aria-label={t`Settings`}
              onClick={() => {
                setMenuOpen(false);
                openSettings();
              }}
            >
              <Settings className="text-muted-foreground" strokeWidth={1.75} />
              <Trans>Settings</Trans>
            </Button>
            <Button
              variant="ghost"
              className="w-full justify-start font-normal"
              aria-label={t`Usage`}
              onClick={() => {
                setMenuOpen(false);
                openSettings("usage");
              }}
            >
              <Gauge className="text-muted-foreground" strokeWidth={1.75} />
              <Trans>Usage</Trans>
            </Button>
            <Button
              variant="ghost"
              className="w-full justify-start font-normal"
              onClick={() =>
                void authClient.signOut().then(() => {
                  clearSpaceSelection();
                  navigate("/");
                })
              }
            >
              <LogOut className="text-muted-foreground" strokeWidth={1.75} />
              <Trans>Log out</Trans>
            </Button>
          </PopoverContent>
        ) : null}
      </Popover>
    </div>
  );
}
