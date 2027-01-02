import { useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import { desktopBridge } from "../../lib/desktop";
import { rpc } from "../../lib/rpc";
import { useUnchanged } from "../../lib/use-unchanged";
import type { ProviderDetail } from "../provider-detail";
import { liveVoiceDetailOf } from "../provider-detail";
import type { Voice } from "./use-voice";
import type { VoiceLineCopy } from "./voice-line";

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
          fix: desktopBridge()?.openMicrophoneSettings && {
            label: t`Open Mac settings`,
            opens: "microphoneSettings",
          },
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
              fix: { label: t`Reconnect`, opens: connection },
            }
          : {
              failed: true,
              sentence: t`Argh, you've hit your ${name} voice limit`,
              fix: { label: t`Change service`, opens: "voiceSettings" },
            };
    }
    return { failed: true, sentence: t`Argh, voice couldn't start` };
  }

  return useUnchanged(copy());
}

/** For assistive tech: each change of state said once, and nothing about who speaks. */
export function useVoiceAnnouncement(live: Voice["live"], line: VoiceLineCopy | undefined) {
  const { t } = useLingui();
  if (line) return line.sentence;
  if (live?.phase === "on") return t`Voice on`;
  return live?.unexplained ? t`Voice paused` : undefined;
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
