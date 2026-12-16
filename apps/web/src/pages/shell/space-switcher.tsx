import { useLingui } from "@lingui/react/macro";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@tangow/ui-web";
import { Plus, Trash2 } from "lucide-react";

export type SwitcherSpace = { id: string; name: string; unread: boolean; canDelete: boolean };

/** The column's head with 2+ spaces: the active space's name over a dot per space, and their menu. */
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
  const active = spaces.find((space) => space.id === activeId);
  if (!active) return null;
  const name = active.name;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-testid="space-switcher"
        aria-label={t`${name}, switch space`}
        className="app-no-drag absolute top-1/2 left-1/2 flex max-w-40 -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 rounded-row px-2.5 py-1 outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 data-popup-open:bg-accent"
      >
        <span className="max-w-full truncate text-row-name text-foreground">{name}</span>
        <span aria-hidden="true" className="flex gap-1">
          {spaces.map((space) => (
            <i
              key={space.id}
              data-active={space.id === activeId ? "" : undefined}
              data-unread={space.unread && space.id !== activeId ? "" : undefined}
              className={`block h-1.25 rounded-full transition-[width] ${
                space.id === activeId
                  ? "w-3.25 bg-foreground"
                  : space.unread
                    ? "w-1.25 bg-foreground"
                    : "w-1.25 bg-foreground-subtle"
              }`}
            />
          ))}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" sideOffset={6} className="w-60">
        <DropdownMenuRadioGroup value={activeId} onValueChange={(id) => onSelect(String(id))}>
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
        {active.canDelete ? (
          <DropdownMenuItem variant="destructive" onClick={() => onDelete(active.id)}>
            <Trash2 />
            {t`Delete space`}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
