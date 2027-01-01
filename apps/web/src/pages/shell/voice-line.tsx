import { useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import { desktopBridge } from "../../lib/desktop";
import { rpc } from "../../lib/rpc";
import { useUnchanged } from "../../lib/use-unchanged";
import type { ProviderDetail } from "../provider-detail";
import { liveVoiceDetailOf } from "../provider-detail";
import { FailureButton, FailureRow } from "./run-failure-line";
import { SystemLine } from "./thread-row";
import type { Voice } from "./use-voice";

export type VoiceLineCopy = {
  sentence: string;
  /** The voice could not open, rather than stopped by itself. */
  failed?: boolean;
  /** Opens `connection` in Settings, else the choice of the voice mode service. */
  fix?: { label: string; connection?: ProviderDetail };
};

/** What the line says: nothing while the name of the service it needs is being read. */
export function useVoiceLine(line: Voice["line"]): VoiceLineCopy | undefined {
  const { t } = useLingui();
  const needsService = line?.end === "refused" || line?.end === "quota";
  const connection = useServiceConnection(needsService ? line.provider : undefined);
  const name = connection?.title;

  function copy(): VoiceLineCopy | undefined {
    switch (line?.end) {
      case undefined:
        return undefined;
      case "idle":
        return { sentence: t`Voice stopped after 2 minutes without speech.` };
      case "limit":
        return { sentence: t`Voice stopped after 30 minutes.` };
      case "blocked":
        return {
          failed: true,
          sentence: desktopBridge()
            ? t`Argh, the microphone is blocked for Tangow`
            : t`Argh, allow the microphone in your browser`,
        };
      case "noMicrophone":
        return { failed: true, sentence: t`Argh, no microphone found` };
      case "refused":
      case "quota":
        if (connection === undefined) return undefined;
        if (connection === null) break;
        return line.end === "refused"
          ? {
              failed: true,
              sentence: t`Argh, ${name} is no longer connected`,
              fix: { label: t`Reconnect`, connection },
            }
          : {
              failed: true,
              sentence: t`Argh, you've hit your ${name} voice limit`,
              fix: { label: t`Change service` },
            };
    }
    return { failed: true, sentence: t`Argh, voice couldn't start` };
  }

  return useUnchanged(copy());
}

/** Undefined while the catalog is read, null when it does not say. */
function useServiceConnection(provider: string | undefined) {
  const [connection, setConnection] = useState<ProviderDetail | null>();
  useEffect(() => {
    if (!provider) return;
    let current = true;
    const found = (next: ProviderDetail | null) => {
      if (current) setConnection(next);
    };
    rpc.voice.catalog().then(
      (catalog) => {
        const live = catalog.find(({ id }) => id === provider)?.live;
        found(live ? liveVoiceDetailOf(provider, live) : null);
      },
      () => found(null),
    );
    return () => {
      current = false;
      setConnection(undefined);
    };
  }, [provider]);
  return provider ? connection : null;
}

/** Why the voice ended. The shell announces it, so the line itself stays silent. */
export function VoiceLine({
  line: { sentence, failed, fix },
  onFix,
}: {
  line: VoiceLineCopy;
  onFix?: (connection?: ProviderDetail) => void;
}) {
  const shared = {
    "data-voice-state": true,
    "data-testid": "voice-line",
    className: "text-balance",
  };
  if (!failed) return <SystemLine {...shared}>{sentence}</SystemLine>;
  return (
    <FailureRow {...shared} sentence={sentence}>
      {fix ? (
        <FailureButton onClick={() => onFix?.(fix.connection)}>{fix.label}</FailureButton>
      ) : null}
    </FailureRow>
  );
}
