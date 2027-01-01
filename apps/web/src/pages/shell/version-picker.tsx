import { useLingui } from "@lingui/react/macro";
import { threadTimeMarkerLabel } from "@tangow/core";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@tangow/ui-web";
import { ChevronDown } from "lucide-react";

/** A pile's versions, newest first, to pick the one the viewer shows. */
export function VersionPicker({
  versions,
  at,
  onPick,
  className,
}: {
  versions: readonly { id: string; createdAt: string }[];
  at: number;
  onPick: (index: number) => void;
  className?: string;
}) {
  const { t, i18n } = useLingui();
  const total = versions.length;
  const label = t`Version ${total - at} of ${total}`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="capsuleSecondary" size="capsule" className={className} />}
      >
        {/* A phone shows the version alone, so the way back to the conversation fits beside it;
            its name keeps both, so the visible word still reaches voice control. */}
        <span className="max-sm:sr-only">{label} </span>
        <span className="sm:hidden">{t`v${total - at}`}</span>
        <ChevronDown aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-(--anchor-width)">
        <DropdownMenuRadioGroup value={at} onValueChange={(index: number) => onPick(index)}>
          {versions.map((version, index) => (
            <DropdownMenuRadioItem key={version.id} value={index} closeOnClick>
              <span className="text-muted-foreground tabular-nums">{t`v${total - index}`}</span>
              <span className="whitespace-nowrap">
                {threadTimeMarkerLabel(version.createdAt, {
                  locale: i18n.locale || "en",
                  today: t`Today`,
                  yesterday: t`Yesterday`,
                  withTime: true,
                })}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
