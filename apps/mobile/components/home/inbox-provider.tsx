import { yourTurnItems } from "@tangow/core";
import { useFocusEffect, useRouter } from "expo-router";
import type { ReactNode } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AccessibilityInfo, Alert, AppState } from "react-native";
import type {
  MobileBot,
  MobileBotSection,
  MobileGroup,
  MobileMe,
  MobileSpace,
  MobileSpaceNavigation,
} from "../../lib/api";
import {
  captureApiRequestContext,
  fetchProfileImage,
  groupFromServer,
  loadSessionToken,
  rpc,
  selectInitialSpace,
} from "../../lib/api";
import { subscribeBotSaved, withSavedAvatar } from "../../lib/bot-page-state";
import { syncDeviceContext } from "../../lib/device-context";
import { failureText } from "../../lib/failure-text";
import { useI18n } from "../../lib/i18n";
import { startInboxPoll } from "../../lib/inbox-poll";
import type { InboxSpace } from "../../lib/inbox-spaces";
import {
  canDeleteInboxSpace,
  primaryInboxBot,
  removeInboxSpace,
  retryInboxSpaceFallback,
  selectInboxSpace,
  unreadConversationCount,
  unreadTabDots,
} from "../../lib/inbox-spaces";
import { syncAppBadge } from "../../lib/live-notifications";
import { followOnboarding } from "../../lib/primary-onboarding";
import { refreshProfilePhoto } from "../../lib/profile-photo";
import { registerPushToken } from "../../lib/push";
import { explainedError, serverMessage } from "../../lib/server-error";

/** What Organize shows for a space: its sections, the section of each chat, Direct messages' place. */
export type OrganizedSpace = {
  spaceId: string;
  botSections: MobileBotSection[];
  sectionOf: ReadonlyMap<string, string | null>;
  directMessages?: MobileSpace["directMessages"];
};

const organizedListeners = new Set<(space: OrganizedSpace) => void>();

/** Organize changed a space: Home shows it at once instead of after its reload on return. */
export function noteOrganized(space: OrganizedSpace): void {
  for (const listener of organizedListeners) listener(space);
}

function placeIn<T extends { id: string; sectionId?: string | null }>(
  organized: OrganizedSpace,
  chats: T[],
): T[] {
  return chats.map((chat) =>
    organized.sectionOf.has(chat.id)
      ? { ...chat, sectionId: organized.sectionOf.get(chat.id) ?? null }
      : chat,
  );
}

function withBotOwners(known: ReadonlyMap<string, boolean>, bots: MobileBot[]) {
  const next = new Map(known);
  for (const bot of bots) next.set(bot.id, bot.isOwner);
  return next;
}

function useInboxState() {
  const { t } = useI18n();
  const router = useRouter();
  const [owners, setOwners] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [bots, setBots] = useState<MobileBot[]>([]);
  const [groups, setGroups] = useState<MobileGroup[]>([]);
  const [botSections, setBotSections] = useState<MobileBotSection[]>([]);
  const [spaces, setSpaces] = useState<MobileSpace[]>([]);
  const [me, setMe] = useState<MobileMe | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The technical text of the last load the server gave no reason for, until one succeeds. */
  const [unreachable, setUnreachable] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [ready, setReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const inboxRequestId = useRef(0);
  const currentSpaceId = useRef<string | null>(null);
  const spaceActionRef = useRef<{ busy: boolean; recoveryId: string | null }>({
    busy: false,
    recoveryId: null,
  });
  const [spaceBusy, setSpaceBusy] = useState(false);
  const [spaceRecoveryId, setSpaceRecoveryId] = useState<string | null>(null);

  const loadBots = useCallback(async () => {
    if (spaceActionRef.current.busy || spaceActionRef.current.recoveryId) return;
    const requestId = ++inboxRequestId.current;
    try {
      const [navigation, nextMe] = await Promise.all([
        rpc<MobileSpaceNavigation>("spaces/list"),
        rpc<MobileMe>("me"),
      ]);
      if (requestId !== inboxRequestId.current) return;
      const saved = await selectInitialSpace(nextMe.spaceId);
      if (requestId !== inboxRequestId.current) return;
      if (!saved) {
        setError(t("Could not save the default space"));
        setUnreachable(null);
        return;
      }
      setError(null);
      setUnreachable(null);
      currentSpaceId.current = navigation.current.id;
      setBots(navigation.current.bots);
      setOwners((known) => withBotOwners(known, navigation.current.bots));
      setBotSections(navigation.current.botSections);
      setGroups(navigation.current.groups.map(groupFromServer));
      setSpaces(navigation.spaces);
      setMe(nextMe);
      syncDeviceContext(nextMe);
      void followOnboarding(nextMe, () => router.push("/onboarding")).catch(() => undefined);
      void syncAppBadge(unreadConversationCount(navigation.spaces)).catch(() => undefined);
      // The photo lives on the session user, not on `me`.
      void refreshProfilePhoto(nextMe.userId, fetchProfileImage).catch(() => undefined);
    } catch (err) {
      if (requestId !== inboxRequestId.current) return;
      // Out of the app, iOS cuts the requests short: the reload on return says how things are.
      if (AppState.currentState !== "active") return;
      // Kept until a load succeeds, so the retries every few seconds never make it blink.
      const reason = serverMessage(err);
      setError(reason || null);
      setUnreachable(reason ? null : String(err));
    }
  }, []);

  const refreshBots = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadBots();
    } finally {
      setRefreshing(false);
    }
  }, [loadBots]);

  const retryInbox = useCallback(async () => {
    setRetrying(true);
    try {
      await loadBots();
    } finally {
      setRetrying(false);
    }
  }, [loadBots]);

  const isUnreachable = unreachable !== null;
  useEffect(() => {
    if (isUnreachable) {
      AccessibilityInfo.announceForAccessibility(t("Oh no, can't reach the server"));
    }
  }, [isUnreachable]);

  useEffect(
    () => subscribeBotSaved((saved) => setBots((list) => withSavedAvatar(list, saved))),
    [],
  );

  useEffect(() => {
    const apply = (organized: OrganizedSpace) => {
      // A reload already on its way would bring back the order from before.
      inboxRequestId.current += 1;
      if (organized.spaceId === currentSpaceId.current) {
        setBotSections(organized.botSections);
        setBots((list) => placeIn(organized, list));
        setGroups((list) => placeIn(organized, list));
      }
      setSpaces((list) =>
        list.map((space) =>
          space.id === organized.spaceId
            ? {
                ...space,
                botSections: organized.botSections,
                bots: placeIn(organized, space.bots),
                groups: placeIn(organized, space.groups),
                ...(organized.directMessages ? { directMessages: organized.directMessages } : {}),
              }
            : space,
        ),
      );
    };
    organizedListeners.add(apply);
    return () => {
      organizedListeners.delete(apply);
    };
  }, []);

  useEffect(() => {
    void loadSessionToken().then((token) => {
      setHasSession(Boolean(token));
      setReady(true);
    });
  }, []);

  useEffect(() => {
    if (!hasSession) return;
    // Nothing to show the user here, but a silent failure means the device quietly
    // stops being paged — leave a breadcrumb in the device log instead.
    void registerPushToken().catch((cause) => console.warn("push registration", cause));
  }, [hasSession]);

  useFocusEffect(
    useCallback(() => {
      if (!hasSession) return;
      return startInboxPoll(loadBots, AppState, 5_000);
    }, [hasSession, loadBots]),
  );

  /** Whether the inbox now shows `spaceId`. */
  async function chooseInboxSpace(spaceId: string): Promise<boolean> {
    if (spaceActionRef.current.busy) return false;
    spaceActionRef.current.busy = true;
    setSpaceBusy(true);
    inboxRequestId.current += 1;
    try {
      const refresh = async () => {
        spaceActionRef.current.recoveryId = null;
        setSpaceRecoveryId(null);
        spaceActionRef.current.busy = false;
        // Home already shows the space from its snapshot: reload quietly, with no pull-to-refresh spinner.
        await loadBots();
      };
      const selected =
        spaceActionRef.current.recoveryId === spaceId
          ? await retryInboxSpaceFallback(spaceId, refresh)
          : await selectInboxSpace(spaceId, refresh);
      if (!selected) throw explainedError(t("Could not switch spaces"));
      return true;
    } catch (err) {
      const message = failureText(err, t("Could not switch spaces"));
      setError(message);
      Alert.alert(message, t("Try again."));
      return false;
    } finally {
      spaceActionRef.current.busy = false;
      setSpaceBusy(false);
    }
  }

  async function deleteInboxSpace(space: InboxSpace) {
    if (
      !canDeleteInboxSpace(space) ||
      spaceActionRef.current.busy ||
      spaceActionRef.current.recoveryId
    )
      return;
    spaceActionRef.current.busy = true;
    setSpaceBusy(true);
    inboxRequestId.current += 1;
    try {
      const recoveryId = await removeInboxSpace(space.id, async () => {
        spaceActionRef.current.busy = false;
        await refreshBots();
      });
      if (recoveryId) {
        spaceActionRef.current.recoveryId = recoveryId;
        setSpaceRecoveryId(recoveryId);
        setError(t("Could not switch spaces"));
        // Loads stop until the space is recovered, so nothing else would take the line away.
        setUnreachable(null);
      }
    } catch (err) {
      Alert.alert(t("Could not delete space"), failureText(err, t("Try again.")));
    } finally {
      spaceActionRef.current.busy = false;
      setSpaceBusy(false);
    }
  }

  const pending = useMemo(() => yourTurnItems(spaces), [spaces]);

  // Compact rosters omit ownership. Only fetch a full roster when an unread bot could be
  // either silenced or shared with us. Remember ownership across space switches.
  useEffect(() => {
    for (const space of spaces) {
      if (!space.bots.some((bot) => bot.unread && !bot.notifyOnFinish && !owners.has(bot.id)))
        continue;
      void captureApiRequestContext(space.id)
        .then((requestContext) => rpc<MobileBot[]>("bots/list", {}, { requestContext }))
        .then((roster) => setOwners((known) => withBotOwners(known, roster)))
        .catch(() => undefined);
    }
  }, [spaces]);

  return {
    bots,
    groups,
    botSections,
    spaces,
    pending,
    unread: unreadTabDots(spaces, pending, me?.primaryBotId, owners),
    primaryBot: primaryInboxBot(spaces, me?.primaryBotId),
    me,
    error,
    setError,
    unreachable,
    retrying,
    retryInbox,
    ready,
    hasSession,
    refreshing,
    spaceActionRef,
    spaceBusy,
    spaceRecoveryId,
    loadBots,
    refreshBots,
    chooseInboxSpace,
    deleteInboxSpace,
  };
}

type Inbox = ReturnType<typeof useInboxState>;

const InboxContext = createContext<Inbox | null>(null);
const InboxNowContext = createContext<(() => Inbox) | null>(null);

/** The one inbox the tabs read: sessions, spaces, bots, groups and what waits for the person. */
export function InboxProvider({ children }: { children: ReactNode }) {
  const inbox = useInboxState();
  const latest = useRef(inbox);
  latest.current = inbox;
  const now = useCallback(() => latest.current, []);
  return (
    <InboxNowContext.Provider value={now}>
      <InboxContext.Provider value={inbox}>{children}</InboxContext.Provider>
    </InboxNowContext.Provider>
  );
}

export function useInbox(): Inbox {
  const inbox = useContext(InboxContext);
  if (!inbox) throw new Error("useInbox needs an InboxProvider");
  return inbox;
}

/** Reads the inbox once, for a screen that must not render again at each of its reloads. */
export function useInboxNow(): () => Inbox {
  const now = useContext(InboxNowContext);
  if (!now) throw new Error("useInboxNow needs an InboxProvider");
  return now;
}
