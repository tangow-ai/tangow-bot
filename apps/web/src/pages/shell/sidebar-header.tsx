import { useLingui } from "@lingui/react/macro";
import type { Bot } from "@tangow/contracts";
import { Popover, PopoverContent, PopoverTrigger } from "@tangow/ui-web";
import { Plus } from "lucide-react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { BotCreatePicker } from "./bot-picker";
import type { Panel } from "./layout";

export type SidebarHeaderProps = {
  createMenuOpen: boolean;
  setCreateMenuOpen: Dispatch<SetStateAction<boolean>>;
  bots: Bot[];
  setPanel: Dispatch<SetStateAction<Panel>>;
  navigate: (path: string) => void;
  setNewSpaceOpen: Dispatch<SetStateAction<boolean>>;
  setPickerInfoTopic: Dispatch<SetStateAction<"group" | "space" | null>>;
};

/**
 * The column's head: Create at its end, at phone width the account at its start, and with 2+
 * spaces the space switcher in the middle.
 */
export function SidebarHeader({
  leading,
  createMenuOpen,
  setCreateMenuOpen,
  bots,
  setPanel,
  navigate,
  setNewSpaceOpen,
  setPickerInfoTopic,
  center,
}: SidebarHeaderProps & { leading: ReactNode; center?: ReactNode }) {
  const { t } = useLingui();
  return (
    <div className="app-drag relative flex h-11.5 shrink-0 items-center justify-between gap-2 px-4 ps-4.5 max-md:ps-4">
      <div className="flex min-w-0 items-center gap-2">{leading}</div>
      {center}
      <div className="relative flex items-center gap-1">
        <Popover open={createMenuOpen} onOpenChange={setCreateMenuOpen}>
          <PopoverTrigger
            className="app-no-drag grid size-hover-icon place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
            title={t`Create`}
            data-testid="create-menu-trigger"
          >
            <Plus size={16} strokeWidth={1.8} aria-hidden="true" />
          </PopoverTrigger>
          {/* Unmount with the state change so the panel it opens never coexists with the menu. */}
          {createMenuOpen ? (
            <PopoverContent
              align="end"
              className="app-no-drag w-auto gap-0 overflow-hidden p-0 data-closed:animate-none"
            >
              <BotCreatePicker
                bots={bots}
                onCreateBot={() => {
                  setCreateMenuOpen(false);
                  setPanel("create");
                }}
                onOpenBot={(id) => {
                  setCreateMenuOpen(false);
                  navigate(`/app/${id}`);
                }}
                onCreateGroup={() => {
                  setCreateMenuOpen(false);
                  setPanel("create-group");
                }}
                onCreateSpace={() => {
                  setCreateMenuOpen(false);
                  setNewSpaceOpen(true);
                }}
                onShowGroupInfo={() => {
                  setCreateMenuOpen(false);
                  setPickerInfoTopic("group");
                }}
                onShowSpaceInfo={() => {
                  setCreateMenuOpen(false);
                  setPickerInfoTopic("space");
                }}
              />
            </PopoverContent>
          ) : null}
        </Popover>
      </div>
    </div>
  );
}
