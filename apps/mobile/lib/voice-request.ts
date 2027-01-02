import type { VoiceStatus } from "@tangow/contracts";
import { router } from "expo-router";
import { rpc } from "./api";

/** The bot the person left to connect a voice service for. */
let request: { botId: string; connected: boolean } | null = null;

export function requestVoice(botId: string) {
  request = { botId, connected: false };
}

/** Whether a service was just connected for this bot. Showing any conversation ends the request. */
export function takeVoiceRequest(botId: string | undefined) {
  const connected = request?.connected && request.botId === botId;
  request = null;
  return Boolean(connected);
}

/** After a connection in Settings: back to the conversation, if voice can now open there. */
export async function returnToVoice() {
  const asked = request;
  if (!asked) return;
  const status = await rpc<VoiceStatus>("voice/status").catch(() => null);
  if (!status?.live || request !== asked) return;
  request = { ...asked, connected: true };
  router.dismissAll();
}
