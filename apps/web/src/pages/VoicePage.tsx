import { Trans, useLingui } from "@lingui/react/macro";
import type {
  ModelCredential,
  VoiceCatalogEntry,
  VoiceCredential,
  VoiceStatus,
} from "@tangow/contracts";
import { Badge, Button, SettingRow } from "@tangow/ui-web";
import { Check, Info } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { VoiceProviderUses } from "../components/VoiceProviderUses";
import { rpc } from "../lib/rpc";
import { PendingRead, SettingsGroup } from "./bot-page/page-kit";
import type { ProviderDetail } from "./ProvidersSettings";
import { VoiceSettingsOverlay } from "./VoiceSettingsOverlay";

export type VoiceUse = "voice-live" | "voice-speech";

type VoiceSetup = {
  catalog: VoiceCatalogEntry[];
  keys: VoiceCredential[];
  signIns: ModelCredential[];
  status: VoiceStatus;
};

async function readSetup(): Promise<VoiceSetup> {
  const [catalog, keys, signIns, status] = await Promise.all([
    rpc.voice.catalog(),
    rpc.voice.credentials(),
    rpc.models.credentials(),
    rpc.voice.status(),
  ]);
  return { catalog, keys, signIns, status };
}

export function VoicePage({
  use,
  onOpenUse,
  onOpenConnection,
  onBusyChange,
}: {
  use: VoiceUse | null;
  onOpenUse: (use: VoiceUse) => void;
  onOpenConnection: (connection?: ProviderDetail) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { t } = useLingui();
  const [setup, setSetup] = useState<VoiceSetup | null>(null);
  const [failed, setFailed] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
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
    setRefusal(null);
    void load();
  }, [use]);

  async function chooseLive(provider: string) {
    if (saving.current) return;
    saving.current = true;
    onBusyChange?.(true);
    setRefusal(null);
    try {
      const status = await rpc.voice.setLive({ provider });
      latestRead.current++;
      setSetup((current) => current && { ...current, status });
    } catch (err) {
      setRefusal(err instanceof Error ? err.message : t`Could not save`);
      await load();
    } finally {
      saving.current = false;
      onBusyChange?.(false);
    }
  }

  if (use === "voice-speech")
    return (
      <VoiceSettingsOverlay
        embedded
        onClose={() => {}}
        onBusyChange={onBusyChange}
        onOpenProviders={() => onOpenConnection()}
      />
    );

  return (
    <div
      data-testid="voice-page"
      className="rk-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-6 pt-5 pb-6 sm:px-8 sm:pb-8"
    >
      {refusal ? (
        <p role="alert" className="text-meta text-destructive">
          {refusal}
        </p>
      ) : null}
      {!setup ? (
        <PendingRead failed={failed} onRetry={() => void load()} />
      ) : use === "voice-live" ? (
        <LiveServices
          setup={setup}
          onChoose={(provider) => void chooseLive(provider)}
          onOpenConnection={onOpenConnection}
        />
      ) : (
        <VoiceUses setup={setup} onOpenUse={onOpenUse} />
      )}
    </div>
  );
}

function VoiceUses({
  setup: { catalog, status },
  onOpenUse,
}: {
  setup: VoiceSetup;
  onOpenUse: (use: VoiceUse) => void;
}) {
  const { t } = useLingui();
  const live = catalog.find((entry) => entry.id === status.liveProvider)?.live;
  const speech = catalog.find((entry) => entry.id === status.provider);
  return (
    <SettingsGroup phoneRows>
      <SettingRow
        data-opens={"voice-live" satisfies VoiceUse}
        phoneRows
        label={<Trans>Voice mode</Trans>}
        value={live?.name ?? t`Choose`}
        chevron
        onClick={() => onOpenUse("voice-live")}
      />
      <SettingRow
        data-opens={"voice-speech" satisfies VoiceUse}
        phoneRows
        label={<Trans>Dictation and read aloud</Trans>}
        subline={speech && !speech.transcribe ? <VoiceProviderUses entry={speech} /> : undefined}
        value={speech?.name ?? t`Choose`}
        chevron
        onClick={() => onOpenUse("voice-speech")}
      />
    </SettingsGroup>
  );
}

function LiveServices({
  setup: { catalog, keys, signIns, status },
  onChoose,
  onOpenConnection,
}: {
  setup: VoiceSetup;
  onChoose: (provider: string) => void;
  onOpenConnection: (connection: ProviderDetail) => void;
}) {
  const { t } = useLingui();
  return (
    <SettingsGroup phoneRows>
      {catalog.flatMap(({ id, live }) => {
        if (!live) return [];
        const { name, subscription } = live;
        const connected = subscription
          ? signIns.some(({ provider }) => provider === subscription)
          : keys.some(({ provider }) => provider === id);
        const openConnection = () =>
          onOpenConnection({
            key: subscription ? `model:${subscription}` : `voice:${id}`,
            title: name,
          });
        if (!connected)
          return (
            <SettingRow
              key={id}
              phoneRows
              label={name}
              subline={subscription ? <Trans>Subscription</Trans> : <Trans>API key</Trans>}
              value={
                live.recommended && !status.liveProvider ? (
                  <Badge variant="secondary">
                    <Trans>Recommended</Trans>
                  </Badge>
                ) : undefined
              }
              chevron
              onClick={openConnection}
            />
          );
        const chosen = id === status.liveProvider;
        return (
          <div key={id} className="flex items-center">
            <SettingRow
              phoneRows
              label={name}
              aria-pressed={chosen}
              value={chosen ? <Check aria-hidden className="size-4 text-foreground" /> : undefined}
              className="min-w-0 flex-1"
              onClick={() => onChoose(id)}
            />
            <Button
              variant="ghost"
              size="icon"
              className="me-1 text-muted-foreground max-md:me-0.5 max-md:size-11"
              aria-label={t`Manage ${name}`}
              onClick={openConnection}
            >
              <Info aria-hidden />
            </Button>
          </div>
        );
      })}
    </SettingsGroup>
  );
}
