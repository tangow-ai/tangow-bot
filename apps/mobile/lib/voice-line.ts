import type { Href } from "expo-router";
import { t } from "./i18n";
import type { VoiceLine, VoiceService } from "./voice-live";

export type VoiceLineCopy = {
  sentence: string;
  /** The voice could not open, rather than stopped by itself. */
  failed?: boolean;
  fix?: { label: string; opens: Href | "phoneSettings" };
};

/** Where a service connects: the sign-in that opens it, else its voice key. */
export function voiceServiceHref({ id, subscription }: Pick<VoiceService, "id" | "subscription">) {
  return {
    pathname: "/providers",
    params: subscription ? { provider: subscription } : { voice: id },
  } as const;
}

/** What the line says: nothing while the name of the service it needs is being read. */
export function voiceLineCopy(line: VoiceLine | null): VoiceLineCopy | undefined {
  const service = line?.service;
  switch (line?.end) {
    case undefined:
      return undefined;
    case "idle":
      return { sentence: t("Voice stopped after 2 minutes without speech.") };
    case "limit":
      return { sentence: t("Voice stopped after 30 minutes.") };
    case "blocked":
      return {
        failed: true,
        sentence: t("Argh, the microphone is blocked for Tangow"),
        fix: { label: t("Open Settings"), opens: "phoneSettings" },
      };
    case "noMicrophone":
      return { failed: true, sentence: t("Argh, no microphone found") };
    case "speaker":
      return { failed: true, sentence: t("Argh, disconnect your speaker to use voice") };
    case "refused":
    case "quota":
      if (service === undefined) return undefined;
      if (service === null) break;
      return line.end === "refused"
        ? {
            failed: true,
            sentence: t("Argh, {name} is no longer connected", { name: service.name }),
            fix: { label: t("Reconnect"), opens: voiceServiceHref(service) },
          }
        : {
            failed: true,
            sentence: t("Argh, you've hit your {name} voice limit", { name: service.name }),
            fix: { label: t("Change service"), opens: "/voice-live" },
          };
  }
  return { failed: true, sentence: t("Argh, voice couldn't start") };
}
