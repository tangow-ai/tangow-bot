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

/** The services that can run voice mode, as the server lists them. */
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

/** What the "Voice mode" row says about the chosen service. */
export function liveServiceSummary(catalog: VoiceCatalogEntry[], status: VoiceStatus) {
  const name = catalog.find((entry) => entry.id === status.liveProvider)?.live?.name;
  const reconnect = status.liveConnections?.[status.liveProvider ?? ""] === "reconnect";
  return { name, reconnect };
}
