import { useLingui } from "@lingui/react/macro";
import { Button, SettingRow } from "@tangow/ui-web";
import { Check, Info } from "lucide-react";
import type { ReactNode } from "react";

const twoLineHeight = "min-h-15 max-md:min-h-15.5";

export function VoiceServiceRow({
  name,
  detail,
  badge,
  connected,
  chosen,
  onChoose,
  onOpenConnection,
}: {
  name: string;
  detail?: ReactNode;
  badge?: ReactNode;
  connected: boolean;
  chosen: boolean;
  onChoose: () => void;
  onOpenConnection: () => void;
}) {
  const { t } = useLingui();
  if (!connected)
    return (
      <SettingRow
        phoneRows
        label={name}
        subline={detail}
        value={badge}
        chevron
        className={twoLineHeight}
        onClick={onOpenConnection}
      />
    );
  return (
    <div className="flex items-center duration-(--duration-hover) ease-quiet hover:has-[[data-slot=setting-row]:hover]:bg-accent has-[[data-slot=setting-row]:active]:bg-accent">
      <SettingRow
        phoneRows
        label={name}
        subline={detail}
        aria-pressed={chosen}
        value={chosen ? <Check aria-hidden className="size-4 text-foreground" /> : undefined}
        className={`${twoLineHeight} min-w-0 flex-1 hover:bg-transparent`}
        onClick={onChoose}
      />
      <Button
        variant="roundIcon"
        size="roundIcon"
        className="me-0.75 max-md:me-0.5 max-md:size-11"
        aria-label={t`Manage ${name}`}
        onClick={onOpenConnection}
      >
        <Info aria-hidden />
      </Button>
    </div>
  );
}
