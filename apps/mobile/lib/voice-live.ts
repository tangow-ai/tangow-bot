import type { LiveVoiceEnd } from "@tangow/core";
import { liveVoiceFailureOf } from "@tangow/core";
import type { PhoneVoice } from "./phone-voice";

/** Turn on when voice mode starts on the phone: until then no setting leads to it. */
export const VOICE_MODE_ON_PHONE = false;

/** `speaker`: the phone plays on a speaker that has no microphone. */
export type PhoneVoiceEnd = LiveVoiceEnd | "speaker";

/** The service a voice opens with, as the voice catalog names it. */
export type VoiceService = { id: string; name: string; company: string; subscription?: string };

/** Why a voice ended, for the end of its bot's conversation. */
export type VoiceLine = {
  botId: string;
  end: Exclude<PhoneVoiceEnd, "lost">;
  /** Undefined while the catalog is read, null when it does not say. */
  service?: VoiceService | null;
};

/** The voice could not open, rather than stopped. */
export function voiceFailureOf(line: VoiceLine | null, botId: string) {
  if (line?.botId !== botId) return undefined;
  return line.end === "speaker" ? line.end : liveVoiceFailureOf(line.end);
}

let current: PhoneVoice | null = null;
let line: VoiceLine | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function set(next: PhoneVoice | null) {
  current = next;
  notify();
}

export function getVoiceLine() {
  return line;
}

export function setVoiceLine(next: VoiceLine | null) {
  line = next;
  notify();
}

/** Without a bot, whichever bot's line is there. */
export function dropVoiceLine(botId?: string) {
  if (line && (!botId || line.botId === botId)) setVoiceLine(null);
}

/** Null ends the voice: its bot stays until the pill has closed. */
export function setPhoneVoice(next: PhoneVoice | null) {
  set(next ?? (current && { ...current, view: null }));
}

export function forgetPhoneVoice() {
  if (!current?.view) set(null);
}

export function listen(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPhoneVoice() {
  return current;
}

export function resetPhoneVoice(botId?: string) {
  dropVoiceLine(botId);
  if (!current || (botId && current.bot.id !== botId)) return;
  current.end();
  set(null);
}
