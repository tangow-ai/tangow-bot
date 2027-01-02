import { useNavigationContainerRef } from "expo-router";
import { useCallback, useSyncExternalStore } from "react";
import { makeMutable } from "react-native-reanimated";
import type { VoiceView } from "../components/voice-pill";
import type { NavState } from "./tab-navigation";
import type { VoiceService } from "./voice-live";
import { getPhoneVoice, getVoiceLine, listen } from "./voice-live";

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
  /** Null until the catalog names it. */
  service: VoiceService | null;
  showThread: (held: boolean | undefined) => void;
  resume: () => void;
  toggleMicrophone: () => void;
  end: () => void;
};

/** Opens the menu of the title the pill covers, while its conversation is on screen. */
export const coveredTitle: { openMenu?: () => void } = {};

/** Where the pill is: 0 in the header of its conversation, 1 on the row below it. */
export const voicePlace = makeMutable(0);

export function usePhoneVoice() {
  return useSyncExternalStore(listen, getPhoneVoice);
}

/** Only whose voice it is, so that a screen does not render again each time the voice changes. */
export function useVoiceBotId() {
  return useSyncExternalStore(listen, () => getPhoneVoice()?.bot.id);
}

/** The service of this bot's voice while it is open, once the catalog has named it. */
export function useVoiceService(botId: string | undefined) {
  return useSyncExternalStore(listen, () => {
    const voice = getPhoneVoice();
    const open = voice?.bot.id === botId && voice?.view && voice.view.phase !== "paused";
    return open ? voice.service : null;
  });
}

export function useVoiceLine() {
  return useSyncExternalStore(listen, getVoiceLine);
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
