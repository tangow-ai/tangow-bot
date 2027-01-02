import type { VoiceCatalogEntry, VoiceStatus } from "@tangow/contracts";

/** Turn on when voice mode starts on the phone: until then no setting leads to it. */
export const VOICE_MODE_ON_PHONE = false;

export type LiveServiceRow = {
  id: string;
  name: string;
  connection: "connected" | "reconnect" | undefined;
  chosen: boolean;
  /** Only while no service is chosen. */
  recommended: boolean;
  opensWith: "subscription" | "apiKey";
  /** Params of the Connections screen opened on what connects this service. */
  connect: { provider: string } | { voice: string };
};

export function liveServiceRows(
  catalog: VoiceCatalogEntry[],
  status: VoiceStatus,
): LiveServiceRow[] {
  return catalog.flatMap(({ id, live }) => {
    if (!live) return [];
    const connection = status.liveConnections?.[id];
    const { subscription } = live;
    return {
      id,
      name: live.name,
      connection,
      chosen: id === status.liveProvider && connection === "connected",
      recommended: Boolean(live.recommended) && !status.liveProvider,
      opensWith: subscription ? "subscription" : "apiKey",
      connect: subscription ? { provider: subscription } : { voice: id },
    };
  });
}

export function liveServiceSummary(catalog: VoiceCatalogEntry[], status: VoiceStatus) {
  const name = catalog.find((entry) => entry.id === status.liveProvider)?.live?.name;
  const reconnect = status.liveConnections?.[status.liveProvider ?? ""] === "reconnect";
  return { name, reconnect };
}

/** The chosen service's voices, when there is a choice to make and the service can be used. */
export function liveVoiceChoice(catalog: VoiceCatalogEntry[], status: VoiceStatus) {
  const provider = status.liveProvider;
  const voices = catalog.find((entry) => entry.id === provider)?.live?.voices;
  if (!provider || !voices || voices.length < 2) return null;
  if (status.liveConnections?.[provider] !== "connected") return null;
  const selected = voices.find((voice) => voice.id === status.liveVoiceId) ?? voices[0];
  return { provider, voices, selected };
}
