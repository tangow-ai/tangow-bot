import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Popover, PopoverContent, PopoverTrigger } from "@tangow/ui-web";
import { Gauge, LogOut, Settings, SlidersHorizontal } from "lucide-react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { authClient } from "../../lib/auth";
import { clearSpaceSelection } from "../../lib/rpc";
import type { SettingsSection } from "../settings-sections";

export type UserMenuProps = {
  menuOpen: boolean;
  setMenuOpen: Dispatch<SetStateAction<boolean>>;
  openSettings: (section?: SettingsSection) => void;
  navigate: (path: string) => void;
};

/** The account's menu: Settings, Usage and Log out, with Customize first where nothing else opens it. */
export function UserMenu({
  menuOpen,
  setMenuOpen,
  openSettings,
  navigate,
  onCustomize,
  side,
  label,
  className,
  children,
}: UserMenuProps & {
  onCustomize?: () => void;
  side: "top" | "bottom";
  label?: string;
  className: string;
  children: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <Popover open={menuOpen} onOpenChange={setMenuOpen}>
      <PopoverTrigger data-testid="user-menu-trigger" aria-label={label} className={className}>
        {children}
      </PopoverTrigger>
      {menuOpen ? (
        <PopoverContent
          side={side}
          align="start"
          className="w-56 gap-0 p-1 data-closed:animate-none"
        >
          {onCustomize ? (
            <Button
              variant="ghost"
              className="w-full justify-start font-normal"
              data-testid="open-customize"
              onClick={() => {
                setMenuOpen(false);
                onCustomize();
              }}
            >
              <SlidersHorizontal className="text-muted-foreground" strokeWidth={1.75} />
              <Trans>Customize</Trans>
            </Button>
          ) : null}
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
  );
}
