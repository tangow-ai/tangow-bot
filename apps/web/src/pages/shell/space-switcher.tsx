import { useLingui } from "@lingui/react/macro";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@tangow/ui-web";
import { Plus, Trash2 } from "lucide-react";

export type SwitcherSpace = { id: string; name: string; unread: boolean; canDelete: boolean };

/** The menu's first choice, which lists every space in the column at once. */
export const ALL_SPACES = "all";

/**
 * The column's head with 2+ spaces: the active space's name, which opens their menu, over a
 * dot per space that switches to it.
 */
export function SpaceSwitcher({
  spaces,
  activeId,
  onSelect,
  onNew,
  onDelete,
}: {
  spaces: SwitcherSpace[];
  activeId: string;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
}) {
  const { t } = useLingui();
  const all = activeId === ALL_SPACES;
  const active = spaces.find((space) => space.id === activeId);
  if (!active && !all) return null;
  const name = active ? active.name : t`All spaces`;
  const index = spaces.findIndex((space) => space.id === activeId);
  const step = (offset: number) => {
    const next = spaces[(index + offset + spaces.length) % spaces.length];
    if (!next) return;
    onSelect(next.id);
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-space-dot="${next.id}"]`)?.focus(),
    );
  };
  return (
    <div className="app-no-drag absolute top-1/2 left-1/2 flex max-w-40 -translate-x-1/2 -translate-y-1/2 flex-col items-center">
      <DropdownMenu>
        <DropdownMenuTrigger
          data-testid="space-switcher"
          aria-label={t`${name}, switch space`}
          className="max-w-full rounded-row px-2.5 py-0.5 outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 data-popup-open:bg-accent"
        >
          <span className="block max-w-full truncate text-row-name text-foreground">{name}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" sideOffset={6} className="w-60">
          <DropdownMenuRadioGroup value={activeId} onValueChange={(id) => onSelect(String(id))}>
            {/* As Mail's All Inboxes: every space at once, above the spaces themselves. */}
            <DropdownMenuRadioItem
              value={ALL_SPACES}
              closeOnClick
              className="pr-2.5 pl-7 [&>[data-slot=dropdown-menu-radio-item-indicator]]:right-auto [&>[data-slot=dropdown-menu-radio-item-indicator]]:left-1.5"
            >
              {t`All spaces`}
            </DropdownMenuRadioItem>
            <DropdownMenuSeparator />
            {spaces.map((space) => (
              <DropdownMenuRadioItem
                key={space.id}
                value={space.id}
                closeOnClick
                // As in macOS menus: the check in a gutter before the name, the unread dot alone at the end.
                className="pr-2.5 pl-7 [&>[data-slot=dropdown-menu-radio-item-indicator]]:right-auto [&>[data-slot=dropdown-menu-radio-item-indicator]]:left-1.5"
              >
                <span className="min-w-0 truncate">{space.name}</span>
                {space.unread ? (
                  <span
                    aria-hidden="true"
                    className="ms-auto size-1.25 shrink-0 rounded-full bg-foreground"
                  />
                ) : null}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onNew}>
            <Plus />
            {t`New space`}
          </DropdownMenuItem>
          {active?.canDelete ? (
            <DropdownMenuItem variant="destructive" onClick={() => onDelete(active.id)}>
              <Trash2 />
              {t`Delete space`}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Each dot switches to its space; the arrows move along them. With every space shown,
          the name says so and the dots have no place to mark. */}
      {all ? null : (
        <div
          role="toolbar"
          aria-label={t`Spaces`}
          className="flex"
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            step(event.key === "ArrowLeft" ? -1 : 1);
          }}
        >
          {spaces.map((space) => {
            const active = space.id === activeId;
            const spaceName = space.name;
            return (
              <Tooltip key={space.id}>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-current={active ? "true" : undefined}
                      aria-label={space.unread ? `${spaceName}${t` (unread)`}` : spaceName}
                      tabIndex={active ? 0 : -1}
                      data-space-dot={space.id}
                      data-active={active ? "" : undefined}
                      data-unread={space.unread && !active ? "" : undefined}
                      onClick={() => {
                        if (!active) onSelect(space.id);
                      }}
                      // A tall, gapless strip: the dot stays small, the target does not.
                      className="group/dot grid h-6 place-items-center px-1.25 outline-none"
                    />
                  }
                >
                  <i
                    aria-hidden="true"
                    className={`block h-1.25 rounded-full outline-ring/60 outline-offset-2 transition-[width] group-focus-visible/dot:outline-2 ${
                      active
                        ? "w-3.25 bg-foreground"
                        : space.unread
                          ? "w-1.25 bg-foreground"
                          : "w-1.25 bg-foreground/30 group-hover/dot:bg-foreground/60"
                    }`}
                  />
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={8}>
                  {spaceName}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      )}
    </div>
  );
}
