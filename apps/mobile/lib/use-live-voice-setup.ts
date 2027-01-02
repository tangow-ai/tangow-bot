import type { VoiceCatalogEntry, VoiceStatus } from "@tangow/contracts";
import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { rpc } from "./api";
import { failureText } from "./failure-text";
import { useI18n } from "./i18n";

type Setup = { catalog: VoiceCatalogEntry[]; status: VoiceStatus };

/** The voice mode services and the person's choice, read again each time the screen shows. */
export function useLiveVoiceSetup() {
  const { t } = useI18n();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const latestRead = useRef(0);

  const load = useCallback(async () => {
    const read = ++latestRead.current;
    try {
      const [catalog, status] = await Promise.all([
        rpc<VoiceCatalogEntry[]>("voice/catalog"),
        rpc<VoiceStatus>("voice/status"),
      ]);
      if (read !== latestRead.current) return;
      setSetup({ catalog, status });
      setError(null);
    } catch (err) {
      if (read === latestRead.current) {
        setError(failureText(err, t("Could not load voice settings")));
      }
    }
  }, [t]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function choose(provider: string, voiceId?: string) {
    if (saving) return false;
    setSaving(true);
    setError(null);
    try {
      const status = await rpc<VoiceStatus>("voice/setLive", { provider, voiceId });
      latestRead.current++;
      setSetup((current) => current && { ...current, status });
      return true;
    } catch (err) {
      await load();
      setError(failureText(err, t("Could not save")));
      return false;
    } finally {
      setSaving(false);
    }
  }

  return { setup, error, saving, choose, retry: load };
}
