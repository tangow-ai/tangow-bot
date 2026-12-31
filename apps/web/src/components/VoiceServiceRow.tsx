import { useLingui } from "@lingui/react/macro";
import { Button, SettingRow } from "@tangow/ui-web";
import { Check, Info } from "lucide-react";
import type { ReactNode } from "react";

/** As tall with one line as with two, so connecting a service does not move the list. */
const rowHeight = "min-h-15 max-md:min-h-15.5";

/** A service a person can use: one press chooses it, or opens its connection when it has none. */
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
        className={rowHeight}
        onClick={onOpenConnection}
      />
    );
  return (
    <div className="flex items-center">
      <SettingRow
        phoneRows
        label={name}
        subline={detail}
        aria-pressed={chosen}
        value={chosen ? <Check aria-hidden className="size-4 text-foreground" /> : undefined}
        className={`${rowHeight} min-w-0 flex-1 active:bg-accent`}
        onClick={onChoose}
      />
      <Button
        variant="roundIcon"
        size="roundIcon"
        className="me-1 max-md:me-0.5 max-md:size-11"
        aria-label={t`Manage ${name}`}
        onClick={onOpenConnection}
      >
        <Info aria-hidden />
      </Button>
    </div>
  );
}
