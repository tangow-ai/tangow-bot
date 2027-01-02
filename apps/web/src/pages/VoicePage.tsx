import { Trans, useLingui } from "@lingui/react/macro";
import type { VoiceCatalogEntry, VoiceCredential, VoiceStatus } from "@tangow/contracts";
import { liveVoiceChoice, liveVoiceServices, liveVoiceSummary } from "@tangow/core";
import { Badge, SettingRow } from "@tangow/ui-web";
import { useEffect, useRef, useState } from "react";
import { VoiceProviderUses } from "../components/VoiceProviderUses";
import { VoiceSelectRow } from "../components/VoiceSelectRow";
import { VoiceServiceRow } from "../components/VoiceServiceRow";
import { failureText } from "../lib/failure-text";
import { rpc } from "../lib/rpc";
import { PendingRead, SettingsGroup } from "./bot-page/page-kit";
import type { ProviderDetail } from "./provider-detail";
import { liveVoiceDetailOf } from "./provider-detail";
import { SpeechServices } from "./SpeechServices";

export type VoiceUse = "voice-live" | "voice-speech";

export type VoiceSetup = {
  catalog: VoiceCatalogEntry[];
  keys: VoiceCredential[];
  status: VoiceStatus;
};

async function readSetup(): Promise<VoiceSetup> {
  const [catalog, keys, status] = await Promise.all([
    rpc.voice.catalog(),
    rpc.voice.credentials(),
    rpc.voice.status(),
  ]);
  return { catalog, keys, status };
}

export function VoicePage({
  use,
  voiceFor,
  onOpenUse,
  onOpenConnection,
  onBusyChange,
}: {
  use: VoiceUse | null;
  voiceFor?: string;
  onOpenUse: (use: VoiceUse) => void;
  onOpenConnection: (connection: ProviderDetail) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { t } = useLingui();
  const [setup, setSetup] = useState<VoiceSetup | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const latestRead = useRef(0);

  async function load() {
    const read = ++latestRead.current;
    setFailed(false);
    try {
      const next = await readSetup();
      if (read === latestRead.current) setSetup(next);
    } catch {
      if (read === latestRead.current) setFailed(true);
    }
  }

  useEffect(() => {
    setError(null);
    void load();
  }, [use]);

  async function save(request: () => Promise<VoiceStatus>) {
    if (saving.current) return;
    saving.current = true;
    onBusyChange?.(true);
    setError(null);
    try {
      const status = await request();
      latestRead.current++;
      const { provider, voiceId } = status;
      setSetup(
        (current) =>
          current && {
            ...current,
            status,
            keys: current.keys.map((key) =>
              key.provider === provider ? { ...key, voiceId } : key,
            ),
          },
      );
    } catch (err) {
      setError(failureText(err, t`Could not save`));
      await load();
    } finally {
      saving.current = false;
      onBusyChange?.(false);
    }
  }

  return (
    <div
      data-testid="voice-page"
      className="rk-scroll flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-6 pt-5 pb-6 sm:px-8 sm:pb-8"
    >
      {error ? (
        <p role="alert" className="text-meta text-destructive">
          {error}
        </p>
      ) : null}
      {!setup ? (
        <PendingRead failed={failed} onRetry={() => void load()} />
      ) : use === "voice-live" ? (
        <>
          <LiveServices
            setup={setup}
            voiceFor={voiceFor}
            onChoose={(provider) => void save(() => rpc.voice.setLive({ provider }))}
            onOpenConnection={onOpenConnection}
          />
          <LiveVoiceChoice
            setup={setup}
            onChoose={(choice) => void save(() => rpc.voice.setLive(choice))}
          />
        </>
      ) : use === "voice-speech" ? (
        <SpeechServices
          setup={setup}
          onSave={(request) => void save(request)}
          onOpenConnection={onOpenConnection}
          onError={setError}
        />
      ) : (
        <VoiceUses setup={setup} onOpenUse={onOpenUse} />
      )}
    </div>
  );
}

function Reconnect() {
  return (
    <span className="text-destructive">
      <Trans>Reconnect</Trans>
    </span>
  );
}

function VoiceUses({
  setup: { catalog, status },
  onOpenUse,
}: {
  setup: VoiceSetup;
  onOpenUse: (use: VoiceUse) => void;
}) {
  const unset = (
    <span className="text-foreground">
      <Trans>Choose</Trans>
    </span>
  );
  const { name, reconnect } = liveVoiceSummary(catalog, status);
  const speech = catalog.find((entry) => entry.id === status.provider);
  return (
    <SettingsGroup phoneRows>
      <SettingRow
        data-opens={"voice-live" satisfies VoiceUse}
        phoneRows
        label={<Trans>Voice mode</Trans>}
        subline={reconnect ? name : undefined}
        value={reconnect ? <Reconnect /> : (name ?? unset)}
        chevron
        onClick={() => onOpenUse("voice-live")}
      />
      <SettingRow
        data-opens={"voice-speech" satisfies VoiceUse}
        phoneRows
        label={<Trans>Dictation and read aloud</Trans>}
        subline={speech && !speech.transcribe ? <VoiceProviderUses entry={speech} /> : undefined}
        value={speech?.name ?? unset}
        chevron
        onClick={() => onOpenUse("voice-speech")}
      />
    </SettingsGroup>
  );
}

function LiveServices({
  setup: { catalog, status },
  voiceFor: botName,
  onChoose,
  onOpenConnection,
}: {
  setup: VoiceSetup;
  voiceFor?: string;
  onChoose: (provider: string) => void;
  onOpenConnection: (connection: ProviderDetail) => void;
}) {
  return (
    <SettingsGroup
      phoneRows
      label={
        botName ? (
          <span className="wrap-anywhere">
            <Trans>Choose a service to talk to {botName}</Trans>
          </span>
        ) : undefined
      }
    >
      {liveVoiceServices(catalog, status).map((service) => {
        const { id, name, subscription, connection } = service;
        const opensWith = subscription ? <Trans>Subscription</Trans> : <Trans>API key</Trans>;
        return (
          <VoiceServiceRow
            key={id}
            name={name}
            detail={connection ? undefined : opensWith}
            badge={
              connection === "reconnect" ? (
                <Reconnect />
              ) : service.recommended ? (
                <Badge variant="secondary">
                  <Trans>Recommended</Trans>
                </Badge>
              ) : undefined
            }
            connected={connection === "connected"}
            chosen={service.chosen}
            onChoose={() => onChoose(id)}
            onOpenConnection={() => onOpenConnection(liveVoiceDetailOf(id, service))}
          />
        );
      })}
    </SettingsGroup>
  );
}

function LiveVoiceChoice({
  setup: { catalog, status },
  onChoose,
}: {
  setup: VoiceSetup;
  onChoose: (choice: { provider: string; voiceId: string }) => void;
}) {
  const choice = liveVoiceChoice(catalog, status);
  if (!choice) return null;
  const { provider, voices, selected } = choice;
  return (
    <SettingsGroup phoneRows>
      <VoiceSelectRow
        voices={voices}
        voiceId={selected.id}
        onChoose={(voiceId) => onChoose({ provider, voiceId })}
      />
    </SettingsGroup>
  );
}
