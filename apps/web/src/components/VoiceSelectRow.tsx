import { useLingui } from "@lingui/react/macro";
import type { VoiceInfo } from "@tangow/contracts";
import { NativeSelect, NativeSelectOption, SettingRow } from "@tangow/ui-web";
import { ChevronsUpDown } from "lucide-react";

export function VoiceSelectRow({
  voices,
  voiceId,
  onChoose,
}: {
  voices: VoiceInfo[];
  voiceId: string;
  onChoose: (voiceId: string) => void;
}) {
  const { t } = useLingui();
  const picked = voices.find(({ id }) => id === voiceId);
  return (
    <div className="relative first:rounded-t-card last:rounded-b-card hover:bg-accent has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-focus-visible:ring-inset">
      <SettingRow
        phoneRows
        aria-hidden
        className="gap-4 *:first:flex-none *:data-[slot=setting-row-value]:min-w-0 *:data-[slot=setting-row-value]:flex-1"
        label={t`Voice`}
        value={
          <span className="flex max-w-full items-center gap-3">
            <span className="min-w-0 text-end text-balance wrap-break-word">{picked?.label}</span>
            <ChevronsUpDown aria-hidden className="size-4 shrink-0" />
          </span>
        }
      />
      {/* The system menu over the row, whose own field would cut a long voice name. */}
      <NativeSelect
        aria-label={t`Voice`}
        className="absolute inset-0 w-full opacity-0 [&>select]:h-full"
        value={voiceId}
        onChange={({ target }) => onChoose(target.value)}
      >
        {/* Without it a missing voice selects the first one, which then cannot be picked. */}
        {picked ? null : <NativeSelectOption value={voiceId} hidden />}
        {voices.map(({ id, label, description }) => (
          <NativeSelectOption key={id} value={id}>
            {description ? `${label} · ${description}` : label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  );
}
