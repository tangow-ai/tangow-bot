import { useLingui } from "@lingui/react/macro";
import type { VoiceInfo, VoiceStatus } from "@tangow/contracts";
import { speakingVoices } from "@tangow/core";
import { NativeSelect, NativeSelectOption, SettingRow } from "@tangow/ui-web";
import { ChevronsUpDown, Play, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { VoiceProviderUses } from "../components/VoiceProviderUses";
import { VoiceServiceRow } from "../components/VoiceServiceRow";
import { failureText } from "../lib/failure-text";
import { rpc } from "../lib/rpc";
import { speaker } from "../lib/tts";
import { SettingsGroup } from "./bot-page/page-kit";
import type { ProviderDetail } from "./provider-detail";
import type { VoiceSetup } from "./VoicePage";

export function SpeechServices({
  setup,
  onSave,
  onOpenConnection,
  onError,
}: {
  setup: VoiceSetup;
  onSave: (save: () => Promise<VoiceStatus>) => void;
  onOpenConnection: (connection: ProviderDetail) => void;
  onError: (message: string | null) => void;
}) {
  const { t } = useLingui();
  const { status } = setup;
  const { catalog, credentials: keys } = speakingVoices(setup.catalog, setup.keys);
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const [playing, setPlaying] = useState(false);
  const sampling = useRef(false);
  const chosen = status.provider;
  const picked = voices.find(({ id }) => id === status.voiceId);

  useEffect(() => {
    setVoices([]);
    if (!chosen) return;
    let active = true;
    rpc.voice.voices({ provider: chosen }).then(
      (listed) => active && setVoices(listed),
      (err: unknown) => active && onError(failureText(err, t`Could not load voice settings`)),
    );
    return () => {
      active = false;
    };
  }, [chosen]);

  useEffect(
    () => () => {
      if (sampling.current) speaker.stop();
    },
    [],
  );

  async function chooseService(provider: string, voiceId: string) {
    const voice = voiceId || (await rpc.voice.voices({ provider }))[0]?.id;
    if (!voice) throw new Error(t`Could not load voice settings`);
    return rpc.voice.setVoice({ provider, voiceId: voice });
  }

  async function playSample() {
    if (sampling.current) return;
    sampling.current = true;
    setPlaying(true);
    onError(null);
    await speaker.speak(t`Hi, this is how I'll sound when I read replies out loud.`);
    sampling.current = false;
    setPlaying(false);
    if (speaker.state.error) onError(speaker.state.error);
  }

  return (
    <>
      <SettingsGroup phoneRows>
        {catalog.map((entry) => {
          const { id, name } = entry;
          const key = keys.find(({ provider }) => provider === id);
          return (
            <VoiceServiceRow
              key={id}
              name={name}
              detail={entry.transcribe ? undefined : <VoiceProviderUses entry={entry} />}
              connected={Boolean(key)}
              chosen={id === chosen}
              onChoose={() => onSave(() => chooseService(id, key?.voiceId ?? ""))}
              onOpenConnection={() => onOpenConnection({ key: `voice:${id}`, title: name })}
            />
          );
        })}
      </SettingsGroup>
      {chosen && voices.length ? (
        <SettingsGroup phoneRows>
          <div className="relative rounded-t-card hover:bg-accent has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-focus-visible:ring-inset">
            <SettingRow
              phoneRows
              aria-hidden
              className="gap-4 *:first:flex-none *:data-[slot=setting-row-value]:min-w-0 *:data-[slot=setting-row-value]:flex-1"
              label={t`Voice`}
              value={
                <span className="flex max-w-full items-center gap-3">
                  <span className="min-w-0 text-end text-balance wrap-break-word">
                    {picked?.label}
                  </span>
                  <ChevronsUpDown aria-hidden className="size-4 shrink-0" />
                </span>
              }
            />
            {/* The system menu over the row, whose own field would cut a long voice name. */}
            <NativeSelect
              aria-label={t`Voice`}
              className="absolute inset-0 w-full opacity-0 [&>select]:h-full"
              value={status.voiceId}
              onChange={({ target }) =>
                onSave(() => rpc.voice.setVoice({ provider: chosen, voiceId: target.value }))
              }
            >
              {/* Without it a missing voice selects the first one, which then cannot be picked. */}
              {picked ? null : <NativeSelectOption value={status.voiceId} hidden />}
              {voices.map(({ id, label, description }) => (
                <NativeSelectOption key={id} value={id}>
                  {description ? `${label} · ${description}` : label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <SettingRow
            phoneRows
            label={playing ? t`Playing…` : t`Hear a sample`}
            value={
              playing ? (
                <Volume2 aria-hidden className="size-4" />
              ) : (
                <Play aria-hidden className="size-4" />
              )
            }
            onClick={() => void playSample()}
          />
        </SettingsGroup>
      ) : null}
    </>
  );
}
