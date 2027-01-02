import type { VoiceCatalogEntry, VoiceStatus } from "@tangow/contracts";

/** The services that can run voice mode, as Settings lists them on every app. */
export function liveVoiceServices(catalog: readonly VoiceCatalogEntry[], status: VoiceStatus) {
  return catalog.flatMap(({ id, live }) => {
    if (!live) return [];
    const connection = status.liveConnections?.[id];
    return {
      id,
      name: live.name,
      /** The model provider whose sign-in opens it. Missing means the person's voice key. */
      subscription: live.subscription,
      connection,
      chosen: id === status.liveProvider && connection === "connected",
      /** Only while no service is chosen. */
      recommended: Boolean(live.recommended) && !status.liveProvider,
    };
  });
}

export type LiveVoiceService = ReturnType<typeof liveVoiceServices>[number];

/** The service in effect, and whether its sign-in must be renewed. */
export function liveVoiceSummary(catalog: readonly VoiceCatalogEntry[], status: VoiceStatus) {
  const name = catalog.find((entry) => entry.id === status.liveProvider)?.live?.name;
  const reconnect = status.liveConnections?.[status.liveProvider ?? ""] === "reconnect";
  return { name, reconnect };
}

/** The chosen service's voices, when there is a choice to make and the service can be used. */
export function liveVoiceChoice(catalog: readonly VoiceCatalogEntry[], status: VoiceStatus) {
  const provider = status.liveProvider;
  const voices = catalog.find((entry) => entry.id === provider)?.live?.voices;
  if (!provider || !voices || voices.length < 2) return null;
  if (status.liveConnections?.[provider] !== "connected") return null;
  const selected = voices.find((voice) => voice.id === status.liveVoiceId) ?? voices[0];
  return { provider, voices, selected };
}
