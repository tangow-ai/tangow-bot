import { useNavigationContainerRef } from "expo-router";
import { useCallback, useSyncExternalStore } from "react";
import { makeMutable } from "react-native-reanimated";
import type { VoiceView } from "../components/voice-pill";
import type { NavState } from "./tab-navigation";

/** The one voice this phone holds, whichever screen is on top. */
export type PhoneVoice = {
  bot: {
    id: string;
    name: string;
    spaceId?: string;
    avatarCharacter?: string | null;
    status?: string;
  };
  /** Null once it has ended, while its pill closes. */
  view: VoiceView | null;
  resume: () => void;
  toggleMicrophone: () => void;
  end: () => void;
};

/** Where the pill is: 0 in the header of its conversation, 1 on the row below it. */
export const voicePlace = makeMutable(0);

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
  set(null);
}

function listen(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePhoneVoice() {
  return useSyncExternalStore(listen, () => current);
}

/** Only whose voice it is, so that a screen does not render again each time the voice changes. */
export function useVoiceBotId() {
  return useSyncExternalStore(listen, () => current?.bot.id);
}

/** Something read from the root stack's state, from any component, each time it changes. */
export function useRootStack<T extends string | boolean | undefined>(
  read: (root: NavState | undefined) => T,
): T {
  const navigation = useNavigationContainerRef();
  const subscribe = useCallback(
    (listener: () => void) => navigation.addListener("state", listener),
    [navigation],
  );
  return useSyncExternalStore(subscribe, () =>
    read(navigation.getRootState()?.routes[0]?.state as NavState | undefined),
  );
}
