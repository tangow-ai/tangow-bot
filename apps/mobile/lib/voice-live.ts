import type { PhoneVoice } from "./phone-voice";

/** Turn on when voice mode starts on the phone: until then no setting leads to it. */
export const VOICE_MODE_ON_PHONE = false;

let current: PhoneVoice | null = null;
const listeners = new Set<() => void>();

function set(next: PhoneVoice | null) {
  current = next;
  for (const listener of listeners) listener();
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
  if (!current || (botId && current.bot.id !== botId)) return;
  current.end();
  set(null);
}
