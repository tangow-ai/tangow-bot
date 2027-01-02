import type { GridNode, NativeLinkMentions, TableActions } from "@tangow/chat-ui/native";
import {
  ChatMarkdown,
  hasMarkdownTable,
  LinkifiedText,
  truncateMarkdownForRender,
} from "@tangow/chat-ui/native";
import type {
  AgentSkillCatalogEntry,
  BackgroundTask,
  Connection,
  ConnectionCatalogItem,
  EntryId,
  GroupPerson,
  MessageBlock,
  MessageReaction,
  Routine,
  RunFailureKind,
  SessionEntry,
  SessionId,
  ThreadItem,
  ThreadMessagePage,
} from "@tangow/contracts";
import {
  ATTACHMENT_MAX_COUNT,
  canReactToThreadMessage,
  MESSAGE_REACTIONS,
} from "@tangow/contracts";
import type {
  ComposerMention,
  ImageStack as ImageStackModel,
  RoutineItem,
  SlashActionId,
  ThreadRow,
  ThreadView,
} from "@tangow/core";
import {
  ACTIVE_RUN_STATUSES,
  abortableDelay,
  answersPendingQuestion,
  appendedEntries,
  attachmentsForThread,
  backgroundTasksByMessage,
  bringsBotReply,
  buildComposerMentionOptions,
  canOpenBotSharing,
  composerSegments,
  drawsNothing,
  editedWaitingDraft,
  failureRepair,
  failureSinceLabel,
  groupLeadBotId,
  imagesOf,
  isAsideOnlyMessage,
  isRunTerminalEvent,
  isSecretAskBlock,
  isWorkingStatus,
  keepUnchangedRows,
  latestTakeoverItemId,
  linkMentionsKey,
  linkMentionsOf,
  loadMentionRoutines,
  mentionChipKey,
  mentionsInDraft,
  opensInReader,
  projectThreadView,
  resolveComposerSendPlan,
  routineResultMessage,
  serializeComposerPrompt,
  skillInDraft,
  skillSourcesOf,
  textWithoutPreviewedLinkLine,
  threadEntriesOf,
  threadTimeMarkerLabel,
  truncateSlashDescription,
  unshownRunReport,
  waitingAnswerTarget,
  waitsOnSecret,
  withEntriesAround,
} from "@tangow/core";
import { botAccentOn, motion, radii, sizes } from "@tangow/ui-tokens";
import * as Clipboard from "expo-clipboard";
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import type { NativeStackNavigationProp } from "expo-router/native-stack";
import type { ParamListBase } from "expo-router/react-navigation";
import { useHeaderHeight } from "expo-router/react-navigation";
import type { ReactElement, ReactNode } from "react";
import {
  cloneElement,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  Keyframe,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { ScrollViewMarker } from "react-native-screens/experimental";
import { AppConnectCard } from "../../../components/AppConnectCard";
import { AgentSteps } from "../../../components/agent-steps";
import {
  AmbientBackground,
  BottomScrollEdge,
  ThreadScrollEdge,
} from "../../../components/ambient-background";
import { AnimatedMessageBubble, MessageArrival } from "../../../components/animated-message-bubble";
import { ApprovalCard } from "../../../components/approval-card";
import { BackgroundTaskRing } from "../../../components/background-task-ring";
import { BotAvatar } from "../../../components/bot-avatar";
import type { BotBubbleMeta } from "../../../components/bot-bubble";
import { BotBubble, BubbleMeta } from "../../../components/bot-bubble";
import { ChoiceCard } from "../../../components/choice-card";
import { ComposerAttachment } from "../../../components/composer-attachment";
import { ComposerLinkPreview } from "../../../components/composer-link-preview";
import {
  ComposerAttachButton,
  ComposerPressFill,
  ComposerShell,
  useComposerPress,
} from "../../../components/composer-shell";
import { ComputerCard } from "../../../components/computer-card";
import { DictationPreview } from "../../../components/dictation-preview";
import { useReduceTransparency } from "../../../components/glass";
import { GroupAvatar } from "../../../components/group-avatar";
import { HeaderName } from "../../../components/header-name";
import { useInboxNow } from "../../../components/home/inbox-provider";
import { useTabBarTop } from "../../../components/home/tab-bar";
import { DrawingPreview } from "../../../components/home-widget-viewer";
import { ImageStack } from "../../../components/image-stack";
import { HandoffDivider, Interstitial } from "../../../components/interstitial";
import { LinkMentionIcon } from "../../../components/link-mention-icon";
import { LinkPreviewCard } from "../../../components/link-preview-card";
import type { MarkdownArtifactPreviewTarget } from "../../../components/markdown-artifact-preview";
import { MarkdownArtifactPreview } from "../../../components/markdown-artifact-preview";
import type {
  MessageActionProps,
  MessageSheetAction,
} from "../../../components/message-actions-sheet";
import { MessageActionsSheet } from "../../../components/message-actions-sheet";
import { MessageRow } from "../../../components/message-row";
import { NativeMenu } from "../../../components/native-menu";
import { NativeSymbol } from "../../../components/native-symbol";
import { PreviewSheet } from "../../../components/preview-sheet";
import { QuestionCard } from "../../../components/question-card";
import { ReactionPill } from "../../../components/reaction-pill";
import {
  FailureCross,
  FailureFix,
  RunFailureLine,
  runFailureSentence,
} from "../../../components/run-failure-line";
import { SecretAskBlock } from "../../../components/secret-ask-block";
import { StackedAvatars } from "../../../components/stacked-avatars";
import { StopContour } from "../../../components/stop-contour";
import { Surface } from "../../../components/surface";
import { TablePreview } from "../../../components/table-preview";
import { ThreadProviders } from "../../../components/thread-providers";
import { TypingBubble } from "../../../components/typing-bubble";
import { UserAvatar } from "../../../components/user-avatar";
import { AgentLabel, UserBubble } from "../../../components/user-bubble";
import { VoiceDisc } from "../../../components/voice-disc";
import { VoiceBackButton, YieldsToVoice } from "../../../components/voice-layer";
import { VoiceLine, VoiceNotice } from "../../../components/voice-line";
import { WidgetCard } from "../../../components/widget-card";
import type {
  MobileBot,
  MobileGroup,
  MobileMe,
  MobileMessage,
  MobileSnapshot,
  MobileThreadResponse,
} from "../../../lib/api";
import {
  applyMobileThreadEvent,
  blockText,
  copyableMobileMessageText,
  currentApiBase,
  listGroups,
  loadSessionToken,
  mergeMobileSnapshot,
  messagingProviderLabel,
  newClientNonce,
  refreshHomeWidgetLibrary,
  refreshHomeWidgets,
  rpc,
  selectedSpaceId,
  selectSpace,
  shouldApplyMobileThreadRefresh,
  subscribeThread,
  withOlderPage,
} from "../../../lib/api";
import { mobileTokens, resolveMobileAppearance } from "../../../lib/appearance";
import type { MobileArtifactTarget } from "../../../lib/artifact-open";
import { openMobileArtifact } from "../../../lib/artifact-open";
import { composerName, questionCardOf } from "../../../lib/ask-card";
import { presentAttachSheet } from "../../../lib/attach-sheet";
import { failureReason } from "../../../lib/bot-activity";
import {
  archiveBot,
  clearConversation,
  confirmClearConversation,
  confirmDeleteBot,
} from "../../../lib/bot-lifecycle";
import { botMessageCard } from "../../../lib/bot-message-card";
import { noteBotRunEnded, subscribeBotSaved, withSavedAvatar } from "../../../lib/bot-page-state";
import { CHAT_MOTION } from "../../../lib/chat-motion";
import { useDebugMode } from "../../../lib/debug-mode";
import type { CardEdits } from "../../../lib/draft-edit";
import { draftEdit, dropDraftEdit, syncDraftEdit } from "../../../lib/draft-edit";
import { failureText } from "../../../lib/failure-text";
import { commitHaptic, selectionHaptic, sendHaptic, successHaptic } from "../../../lib/haptics";
import { dateLocaleForUi, t, useI18n } from "../../../lib/i18n";
import type { ImageViewerPayload } from "../../../lib/image-viewer";
import {
  IMAGE_VIEWER_HREF,
  setImageViewerPayload,
  useThreadHeldByImageViewer,
} from "../../../lib/image-viewer";
import { userInitials } from "../../../lib/inbox";
import { presentIosActionSheet } from "../../../lib/ios-action-sheet";
import { useKeyboardSlide } from "../../../lib/keyboard-slide";
import { saveLastBotId } from "../../../lib/last-bot";
import {
  blocksWithoutPreviewedLinkLine,
  cardReplacesBubble,
  linkPreviewCardOf,
} from "../../../lib/link-preview";
import {
  dismissThreadNotifications,
  resumeLiveNotifications,
  setOpenNotificationThread,
} from "../../../lib/live-notifications";
import { messageArrivalStaggerMs, useMessageArrivals } from "../../../lib/message-arrivals";
import {
  hasVisibleMessagePresentation,
  memoryNoteLine,
  messagePresentationSegments,
  skillLineRoute,
  skillLineSegment,
  visibleMessageBlocks,
} from "../../../lib/message-presentation";
import { native, useMobileTokens, useResolvedAppearance } from "../../../lib/native";
import type { MenuAction } from "../../../lib/native-menu";
import { openingRowCount } from "../../../lib/opening-rows";
import { coveredTitle, useVoiceBotId, useVoiceLine } from "../../../lib/phone-voice";
import type { PickedAttachment } from "../../../lib/pick-attachments";
import {
  pickDocuments,
  pickFromLibrary,
  pickImages,
  takePhoto,
} from "../../../lib/pick-attachments";
import { pinnedJumpOffset } from "../../../lib/pinned-jump";
import { reactionPopKey, useReactionPops } from "../../../lib/reaction-pop";
import { threadRefreshDelayMs } from "../../../lib/refresh";
import { explainedError } from "../../../lib/server-error";
import { isViewedRunLine, originSession } from "../../../lib/session-sheet";
import { rosterMuted, sharedWithMe, threadBotActions } from "../../../lib/shared-bot";
import { closeSheet, openSheet } from "../../../lib/sheet";
import { syncSpawnBotEdit } from "../../../lib/spawn-bot-edit";
import { hexWithAlpha } from "../../../lib/stop-contour-math";
import { openChat } from "../../../lib/tab-navigation";
import { shadowsForAppearance } from "../../../lib/theme";
import type { ThreadScrollAction, ThreadScrollState } from "../../../lib/thread-scroll";
import { ThreadScrollBehavior } from "../../../lib/thread-scroll";
import { nativeTextStyle } from "../../../lib/typography";
import type {
  ComposerContent,
  ComposerHandle,
  ThreadComposerOptions,
} from "../../../lib/use-thread-composer";
import { useThreadComposer } from "../../../lib/use-thread-composer";
import { useVoiceNotice } from "../../../lib/use-voice-notice";
import { useVoicePlace } from "../../../lib/use-voice-place";
import { useVoicePress } from "../../../lib/use-voice-press";
import { speakText } from "../../../lib/voice";
import { voiceLineCopy } from "../../../lib/voice-line";
import { dropVoiceLine, getPhoneVoice } from "../../../lib/voice-live";
import { AVATAR, DETACHED_DROP, NAME_GAP, TITLE } from "../../../lib/voice-pill-shape";
import { startPhoneVoice } from "../../../lib/voice-session";

type PendingAttachment = PickedAttachment & { threadKey: string };
type ReplyTarget = { message: MobileMessage; messageId: EntryId; artifactId?: string };
type NoteItem = Extract<ThreadItem, { kind: "note" }>;
type CardTarget = { runId: string; entryId: string };

/**
 * How the thread frames a message, derived from the blocks it is about to draw
 * — same two shapes as the web transcript. `row` is something a bot or the
 * person said (a bot's question or approval is a normal row too, its
 * FramedBlock card is just the row's body), `aside` a quiet note between
 * messages.
 */
type MessageChrome = "row" | "aside";

const CARD_ONLY_BLOCK_KINDS = new Set<string>([
  "ask",
  "choice",
  "channel_message",
  "computer",
  "meta",
  "child_bot",
  "image",
  "file",
  "widget",
]);

/** Gaps from design contract § Grouping: 3 within a group, 14 between groups
 * (replaces the old `MESSAGE_GAP` / `ASIDE_GAP` for both rows and asides), 0
 * between two consecutive asides. */
const GROUP_GAP = 14;
const WITHIN_GROUP_GAP = 3;
/** Avatar column (`sizes.message`, 32) plus its gap (8): a bot row's
 * reactions, and a card's indent, line up under its group's prose in multi.
 * 0 in mono, which has no avatar column. */
const FRAMED_INDENT = sizes.message + 8;

function formatAttachmentSkip(item: { name: string; reason: string }): string {
  const name = item.name === "camera" ? t("Camera") : item.name;
  if (item.reason === "permission denied") return t("{name} (permission denied)", { name });
  if (item.reason === "over 10 MiB") return t("{name} (over 10 MiB)", { name });
  if (item.reason === "unsupported type") return t("{name} (unsupported type)", { name });
  const maxMatch = /^max (\d+) attachments$/.exec(item.reason);
  if (maxMatch) {
    return t("{name} (max {count} attachments)", {
      name,
      count: maxMatch[1] ?? "",
    });
  }
  return `${name} (${item.reason})`;
}

function isLiveMessage(item: ThreadItem): item is Extract<MobileMessage, { role: "bot" }> {
  return item.kind === "message" && item.role === "bot" && item.live === true;
}

function isAsideItem(item: ThreadItem, showSteps: boolean): boolean {
  switch (item.kind) {
    case "message":
      return isAsideOnlyMessage(visibleMessageBlocks(item.blocks, showSteps));
    case "handoff":
    case "botMessage":
    case "note":
      return true;
    default:
      return false;
  }
}

function isActiveStatus(status: string | undefined): boolean {
  return ACTIVE_RUN_STATUSES.some((active) => active === status);
}

type NotificationRouteState = "loading" | "ready" | "failed";

const KEEP_VISIBLE_POSITION = { minIndexForVisible: 0 };
const NO_MEMBERS: MobileGroup["members"] = [];
const PAGE_OPENED_FALLBACK_MS = 1000;
const AnimatedKeyboardAvoidingView = Animated.createAnimatedComponent(KeyboardAvoidingView);
/** Between the thread and the composer row. The thread draws into it under a fade, so a question card's shadow dies out there instead of ending on the list's edge. */
const COMPOSER_GAP = 16;
/** The thread column's side margin. The thread draws into it too, for the same shadow. */
const THREAD_GUTTER = 14;
/** Where the thread draws past its column, and the room it gives back inside. */
const BLEED_STYLE = { marginHorizontal: -THREAD_GUTTER };
/** The composer row's height before its first layout: one line, the home indicator below. */
const COMPOSER_ROW_ESTIMATE = 100;

/**
 * Holds the composer row's measured height. The thread and the composer render inside it, so a
 * composer that grows (a new line, a picker) re-renders them and not the rest of `Thread`; the
 * list's rows keep their renderer and skip.
 */
function ComposerInset({
  onResize,
  children,
}: {
  onResize: (height: number) => void;
  children: (height: number, onComposerLayout: (event: LayoutChangeEvent) => void) => ReactNode;
}) {
  const [height, setHeight] = useState(COMPOSER_ROW_ESTIMATE);
  // After the commit that pads the list, so a scroll lands on its new edge.
  useEffect(() => onResize(height), [height]);
  return children(height, (event) => setHeight(Math.round(event.nativeEvent.layout.height)));
}

/**
 * Owns what the person is writing: the draft, its picked mentions and skill, the pickers, focus,
 * dictation and the link preview. Typing re-renders the composer only: in `Thread` every keystroke
 * re-rendered each visible row. `Thread` loads a message to edit through `ref`.
 */
function ThreadComposer({
  children,
  ...options
}: ThreadComposerOptions & {
  children: (composer: ReturnType<typeof useThreadComposer>) => ReactNode;
}) {
  return children(useThreadComposer(options));
}

export default function ThreadRoute() {
  const tokens = useMobileTokens();
  const { t } = useI18n();
  const router = useRouter();
  const { spaceId } = useLocalSearchParams<{ spaceId?: string | string[] }>();
  const requestedSpaceId = typeof spaceId === "string" && spaceId ? spaceId : null;
  const invalidSpaceId = spaceId !== undefined && requestedSpaceId === null;
  const pageOpened = usePageOpened();
  // A second widget tap can reuse this screen with new params. Only remember
  // the original selection for links without a space, even across tab switches.
  const [initialSpaceId] = useState(selectedSpaceId);
  const ownSpaceId = requestedSpaceId ?? initialSpaceId;
  const routeMatchesSelectedSpace = ownSpaceId === null || selectedSpaceId() === ownSpaceId;
  const [routeState, setRouteState] = useState<NotificationRouteState>(() => {
    if (invalidSpaceId) return "failed";
    return routeMatchesSelectedSpace ? "ready" : "loading";
  });
  // Bumped after taking the space back: the thread loaded meanwhile under another space reloads.
  const [spaceEpoch, setSpaceEpoch] = useState(0);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      if (invalidSpaceId) setRouteState("failed");
      else if (!ownSpaceId || selectedSpaceId() === ownSpaceId) setRouteState("ready");
      else {
        setRouteState("loading");
        void selectSpace(ownSpaceId).then((selected) => {
          if (cancelled) return;
          setSpaceEpoch((epoch) => epoch + 1);
          setRouteState(selected ? "ready" : "failed");
        });
      }
      return () => {
        cancelled = true;
      };
    }, [invalidSpaceId, ownSpaceId]),
  );

  if (routeState === "ready" && !invalidSpaceId && routeMatchesSelectedSpace)
    return <Thread key={spaceEpoch} pageOpened={pageOpened} />;
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: tokens.background,
      }}
    >
      {routeState !== "failed" ? (
        <ActivityIndicator color={tokens.foreground} />
      ) : (
        <Pressable accessibilityRole="button" onPress={() => router.dismissAll()}>
          <Text style={{ color: tokens.foreground, fontSize: 16 }}>{t("Return to inbox")}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Whether the page has finished sliding in. */
function usePageOpened(): boolean {
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>();
  const [opened, setOpened] = useState(false);
  useLayoutEffect(() => {
    if (opened) return;
    const open = () => setOpened(true);
    const unsubscribe = navigation.addListener("transitionEnd", (event) => {
      if (!event.data.closing) open();
    });
    // A slide that is caught and let go again may never report its end.
    const timer = setTimeout(open, PAGE_OPENED_FALLBACK_MS);
    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, [navigation, opened]);
  return opened;
}

function Thread({ pageOpened }: { pageOpened: boolean }) {
  const colorScheme = useResolvedAppearance();
  const tokens = mobileTokens();
  const [botActionsOpen, setBotActionsOpen] = useState(false);
  const { locale, t } = useI18n();
  const navigation = useNavigation();
  const router = useRouter();
  const headerHeight = useHeaderHeight();
  const { height: windowHeight } = useWindowDimensions();
  // The composer floats over the thread's end; the thread keeps its last message above it.
  const composerHeightRef = useRef(COMPOSER_ROW_ESTIMATE);
  const barTransparent = !useReduceTransparency();
  // Under an opaque bar, iOS left a band painted over the thread after the slide: that case resizes.
  const keyboardSlides = Platform.OS === "ios" && barTransparent;
  const keyboardSlidesRef = useRef(keyboardSlides);
  keyboardSlidesRef.current = keyboardSlides;
  // Only the resize reads the keyboard's visibility: the slide runs on the UI thread, and a render
  // of the whole thread as the keyboard starts made the composer trail it.
  const keyboardResizes = useKeyboardState(
    (state) => state.isVisible && !keyboardSlidesRef.current,
  );
  // The composer rests 10 pt above the tab bar; with the keyboard up it follows the keyboard, which covers the bar.
  const closedBottomInset = useTabBarTop() + 10;
  // The slide keeps the closed inset and stops 10 pt above the keyboard: swapping the inset only
  // once the keyboard had hidden dropped the composer to the bottom, then bumped it back up.
  const composerBottomInset = keyboardResizes ? 8 : closedBottomInset;
  const keyboardSlide = useKeyboardSlide(keyboardSlides, closedBottomInset - 10);
  // What of the thread's top sits under the bar.
  const underBar = barTransparent ? headerHeight : 0;
  const { botId, groupId, name, messageId, jumpId, editWidget } = useLocalSearchParams<{
    botId?: string;
    groupId?: string;
    name?: string;
    messageId?: string;
    jumpId?: string;
    editWidget?: string;
  }>();
  const inGroup = Boolean(groupId);
  const voiceId = useVoiceBotId();
  const holdsVoice = !inGroup && voiceId !== undefined && voiceId === botId;
  // Another bot's voice floats on the row below the bar: the oldest messages stop under it.
  const underVoice = voiceId !== undefined && !holdsVoice;
  const topRoom = underBar + 8 + (underVoice ? DETACHED_DROP : 0);
  const pillEnd = underBar + DETACHED_DROP;
  const scroll = useRef<FlatList<ThreadRow>>(null);
  const pinnedScroll = useRef<ScrollView>(null);
  // Opening on a message: its row, the page's viewport and its content, measured as they lay out.
  // The row stays held in place until the reader drags, as cards above it may still grow (artifacts load).
  const pinnedJump = useRef({
    rowId: null as string | null,
    rowY: 0,
    rowHeight: 0,
    viewport: 0,
    content: 0,
  });
  const scrollBehavior = useRef(new ThreadScrollBehavior());
  const userDragging = useRef(false);
  const loadingOlderContent = useRef(false);
  const expandedHistoryThread = useRef<string | null>(null);
  const historyEpoch = useRef(0);
  const jumpGeneration = useRef(0);
  const pinnedAroundRef = useRef<{
    botId?: string;
    groupId?: string;
    messageId: string;
    generation: number;
  } | null>(null);
  const jumpScrollTarget = useRef<string | null>(null);
  const activeBotId = useRef(botId);
  activeBotId.current = botId;
  const activeGroupId = useRef(groupId);
  activeGroupId.current = groupId;
  const routeName = useRef(name);
  routeName.current = name;
  const mentionBotsRefreshGeneration = useRef(0);
  const mentionBotsAppliedGeneration = useRef(0);
  const readVisibleTarget = useRef<string | null>(null);
  const threadKey = groupId ?? botId;
  const [threadScrollState, setThreadScrollState] = useState<ThreadScrollState>(() =>
    scrollBehavior.current.state(),
  );
  useLayoutEffect(() => {
    scrollBehavior.current.openThread(threadKey ?? "");
    expandedHistoryThread.current = null;
    pinnedAroundRef.current = null;
    jumpScrollTarget.current = null;
    loadingOlderContent.current = false;
    setThreadScrollState(scrollBehavior.current.state());
  }, [threadKey]);
  const reducedMotion = useReducedMotion();
  const artifactTarget: MobileArtifactTarget | undefined = groupId
    ? { groupId }
    : botId
      ? { botId }
      : undefined;
  const [snap, setSnap] = useState<MobileSnapshot | null>(null);
  // Everything the messages do not need waits until they have loaded, or failed to, and until the
  // page is in place: drawn during its slide, it would make the slide jump.
  const [settledThread, setSettledThread] = useState<string | null>(null);
  const threadSettled = pageOpened && threadKey !== undefined && settledThread === threadKey;
  const activeThreadId = useRef<string | undefined>(undefined);
  const [agentSkills, setAgentSkills] = useState<AgentSkillCatalogEntry[]>([]);
  // The inbox already knows this chat: its bot's picture and its group's people need not wait.
  const inboxNow = useInboxNow();
  const [opening] = useState(() => {
    const { bots, groups } = inboxNow();
    // Opening a chat of another space selects it before the inbox reloads.
    const here = (chat: { spaceId?: string }) => chat.spaceId === selectedSpaceId();
    return { bots: bots.filter(here), groups: groups.filter(here) };
  });
  const [mentionBots, setMentionBots] = useState<MobileBot[]>(opening.bots);
  const [mentionGroups, setMentionGroups] = useState<MobileGroup[]>(opening.groups);
  const [mentionRoutines, setMentionRoutines] = useState<Array<Routine & { botName?: string }>>([]);
  const [mentionConnectors, setMentionConnectors] = useState<
    Array<{
      id: string;
      name: string;
      authStatus: "connected" | "needs_auth";
      connectionId?: string;
    }>
  >([]);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  // Android only: the attach dialog's open state, closed by `presentAttachSheet` on every path
  // out, and as a safety net below when the app returns to the foreground.
  const [attachSheetOpen, setAttachSheetOpen] = useState(false);
  const composer = useRef<ComposerHandle>(null);
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null);
  const [rewindTarget, setRewindTarget] = useState<MobileMessage | null>(null);
  // ponytail: artifact ids ride along invisibly — mobile has no attachment chips to restore into.
  const [rewindArtifactIds, setRewindArtifactIds] = useState<string[]>([]);
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // The sheet a long press opened, closed if the screen moves to another thread.
  const messageSheetOwner = useRef<string | null>(null);
  const [markdownPreview, setMarkdownPreview] = useState<MarkdownArtifactPreviewTarget | null>(
    null,
  );
  const [stepSession, setStepSession] = useState<OpenedSession | null>(null);
  const openStepSession = useCallback(
    (sessionId: SessionId, title: string) =>
      setStepSession({ title, load: () => sessionEntries(sessionId) }),
    [],
  );
  // A tapped markdown table opens whole, as records, in `TablePreview`.
  const [tablePreview, setTablePreview] = useState<GridNode | null>(null);
  // The live list's scroll offset, and whether the pinned page (a plain
  // ScrollView, not inverted) is showing instead of it.
  const listOffset = useRef(0);
  const pinnedPageShowing = useRef(false);
  const contentChanged = useRef(() => {});
  const tableActions = useMemo<TableActions>(
    () => ({ open: setTablePreview, label: () => t("Table"), hint: t("Opens the full table") }),
    [t],
  );
  // Only the run's owner may edit a Create bot card; until this loads, nobody gets Edit.
  const [viewer, setViewer] = useState<Pick<MobileMe, "userId" | "name" | "primaryBotId">>();
  const viewerUserId = viewer?.userId;
  useFocusEffect(
    useCallback(() => {
      void rpc<MobileMe>("me")
        .then(setViewer)
        .catch(() => undefined);
    }, []),
  );
  const showSteps = useDebugMode();
  const currentGroup = groupId ? mentionGroups.find((group) => group.id === groupId) : undefined;
  // A message carrying no author is the creator's.
  const creatorId = currentGroup?.creatorId;
  // Several people share a group's history: nobody rewinds it under the others.
  const sharedHistory = (currentGroup?.people.length ?? 0) > 1;
  const threadRuns = useMemo(
    () => snap?.activeRuns ?? (snap?.run ? [snap.run] : []),
    [snap?.activeRuns, snap?.run],
  );
  // Another person's run waits on them alone: its card shows, with nothing to answer here. A run
  // that does not say whose it is (an older server, or one seen only starting) stays answerable,
  // and the server decides.
  const othersRuns = useMemo(
    () =>
      new Set(
        threadRuns.flatMap((run) =>
          run.userId && viewerUserId && run.userId !== viewerUserId ? [run.id] : [],
        ),
      ),
    [threadRuns, viewerUserId],
  );
  const drawnRows = useRef<ReadonlyMap<string, ThreadRow>>(new Map());
  const liveView = useMemo((): ThreadView => {
    const projected = projectThreadView(snap?.entries ?? [], {
      rendersNothing: (item) =>
        drawsNothing(item, (blocks) => hasVisibleMessagePresentation(blocks, showSteps)),
      progress: snap?.layer,
      imageStacks: true,
      othersRun: (runId) => othersRuns.has(runId),
      endedRuns: snap?.endedRuns,
    });
    const rows = keepUnchangedRows(drawnRows.current, projected.rows);
    drawnRows.current = new Map(rows.map((row) => [row.item.id, row]));
    return { ...projected, rows };
  }, [snap?.entries, snap?.layer, snap?.endedRuns, showSteps, othersRuns]);
  // The image viewer zooms out of a stack in the list. A run adding images, a helper's report or a
  // recap while it is open can fold that stack's row away, and the list would recycle the very view
  // the system hid as the zoom's source, leaving a hole. So the thread keeps the view it had until
  // the viewer is gone; what arrived meanwhile then comes in as new.
  const viewerHoldsThread = useThreadHeldByImageViewer();
  const voiceBot = Platform.OS === "ios" && !inGroup && snap?.botId === botId;
  const secret = voiceBot && waitsOnSecret(snap, liveView);
  useFocusEffect(
    useCallback(() => {
      if (!holdsVoice || !voiceBot) return;
      const voice = getPhoneVoice();
      voice?.showThread(secret);
      return () => voice?.showThread(undefined);
    }, [holdsVoice, voiceBot, secret]),
  );
  const heldView = useRef<ThreadView | null>(null);
  if (!viewerHoldsThread) heldView.current = null;
  else heldView.current ??= liveView;
  const view = heldView.current ?? liveView;
  const rows = view.rows;
  const waiting = view.waiting;
  const waitingRef = useRef(waiting);
  waitingRef.current = waiting;
  const lastRow = rows.at(-1);
  // An image joining the last stack is the thread's newest message, though it draws no row.
  const latestMessageId = lastRow ? (lastRow.imageStack?.front.item.id ?? lastRow.item.id) : null;
  const rowIndex = useMemo(() => new Map(rows.map((row, index) => [row.item.id, index])), [rows]);
  const rewindIndex = rewindTarget
    ? (rowIndex.get(view.rowOf.get(rewindTarget.id) ?? rewindTarget.id) ?? -1)
    : -1;
  const rewindRemovedCount = rewindIndex >= 0 ? rows.length - rewindIndex - 1 : 0;
  const activePendingAttachments = attachmentsForThread(pendingAttachments, threadKey);
  const composerMentionTargets = useMemo(
    () =>
      buildComposerMentionOptions({
        query: "",
        includeEveryone: inGroup,
        currentGroupId: groupId,
        currentBotId: groupId ? null : botId,
        bots: mentionBots.map((bot) => ({
          id: bot.id,
          name: bot.name,
          color: bot.color,
          avatarCharacter: bot.avatarCharacter,
        })),
        groups: mentionGroups.map((group) => ({
          id: group.id,
          name: group.name,
          botIds: group.members.map((member) => member.botId),
        })),
        routines: mentionRoutines.map((routine) => ({
          id: routine.id,
          name: routine.name,
          crons: routine.crons,
          botId: routine.botId,
          botName: routine.botName,
        })),
        connectors: mentionConnectors,
      }),
    [botId, groupId, inGroup, mentionBots, mentionConnectors, mentionGroups, mentionRoutines],
  );
  const currentBot = botId ? mentionBots.find((bot) => bot.id === botId) : undefined;
  // Your own thread with a bot shared with you: nothing here leads to its owner's screens.
  const shared = !inGroup && sharedWithMe(currentBot);
  const displayName = currentBot?.name ?? currentGroup?.name ?? name;
  const notificationThreadId = snap?.threadId ?? currentBot?.threadId;
  activeThreadId.current = notificationThreadId;
  const [attachmentsRowWidth, setAttachmentsRowWidth] = useState<number | undefined>();
  const currentBotStatus = snap ? snap.run?.status : currentBot?.status;
  const liveItems = useMemo(
    () => rows.flatMap((row) => (isLiveMessage(row.item) ? [row.item] : [])),
    [rows],
  );
  const hasLiveProgress = liveItems.length > 0;
  // One bot only: an activity line names one bot's tool, so it would mislabel a group.
  const activityLabel = view.activityLabel;
  // Liveness comes from the run, never from the card's own state.
  const takeoverItemId = useMemo(
    () =>
      latestTakeoverItemId(
        view.rows.map((row) => row.item),
        threadRuns.filter((run) => !othersRuns.has(run.id)),
      ),
    [view.rows, threadRuns, othersRuns],
  );
  // Another person's live computer card, with the name of who it waits on.
  const takeoverWaitingOn = useMemo(() => {
    const items = view.rows.map((row) => row.item);
    return new Map(
      threadRuns.flatMap((run) => {
        const itemId = othersRuns.has(run.id) ? latestTakeoverItemId(items, [run]) : null;
        const name =
          snap?.people?.find((person) => person.userId === run.userId)?.name ??
          currentGroup?.people.find((person) => person.userId === run.userId)?.name ??
          "";
        return itemId ? [[itemId, name] as const] : [];
      }),
    );
  }, [view.rows, threadRuns, othersRuns, snap?.people, currentGroup?.people]);
  const busyRuns = useMemo(
    () => threadRuns.filter((run) => isWorkingStatus(run.status)),
    [threadRuns],
  );
  const workingRuns = useMemo(
    () => busyRuns.filter((run) => run.id !== waiting?.runId),
    [busyRuns, waiting?.runId],
  );
  const workingGroupBots = useMemo(() => {
    if (!inGroup) return [];
    const seen = new Set<string>();
    return workingRuns.flatMap((run) => {
      if (!run.botId || seen.has(run.botId)) return [];
      const member = snap?.members?.find((candidate) => candidate.botId === run.botId);
      if (!member) return [];
      seen.add(run.botId);
      return [{ ...member, status: run.status }];
    });
  }, [inGroup, snap?.members, workingRuns]);
  const botWorking = isWorkingStatus(currentBotStatus) && snap?.run?.id !== waiting?.runId;
  // Stop follows the run, as on web: it stays while a bot waits on the person.
  const stoppable = inGroup
    ? threadRuns.some((run) => isActiveStatus(run.status))
    : isActiveStatus(currentBotStatus);
  // A run may have renamed or deleted a widget that a card shows.
  useEffect(() => {
    if (!stoppable) void refreshHomeWidgets();
  }, [stoppable]);
  // A send without a mention goes to the bot, or to a group's lead.
  const sendsTo = inGroup
    ? groupLeadBotId(
        (snap?.members ?? []).map((member) => ({ id: member.botId })),
        currentGroup?.leadBotId,
      )
    : botId;
  const answerName =
    sendsTo && answersPendingQuestion(view, sendsTo, threadRuns)
      ? (mentionBots.find((bot) => bot.id === sendsTo)?.name ??
        snap?.members?.find((member) => member.botId === sendsTo)?.name)
      : undefined;

  useEffect(() => {
    if (!threadSettled) return;
    void rpc<AgentSkillCatalogEntry[]>("agentSkills/list")
      .then(setAgentSkills)
      .catch(() => setAgentSkills([]));
  }, [threadSettled]);

  useEffect(() => {
    setThreadScrollState(scrollBehavior.current.state());
  }, [threadKey]);

  useEffect(
    () => subscribeBotSaved((saved) => setMentionBots((list) => withSavedAvatar(list, saved))),
    [],
  );

  const refreshMentionBots = useCallback(async () => {
    if (!botId && !groupId) return;
    const generation = ++mentionBotsRefreshGeneration.current;
    const targetBotId = botId;
    try {
      const bots = await rpc<MobileBot[]>("bots/list");
      // Apply any successful response that is still the newest applied so far.
      // A later failed refresh must not discard an earlier success.
      if (generation < mentionBotsAppliedGeneration.current) return;
      if (targetBotId !== activeBotId.current) return;
      mentionBotsAppliedGeneration.current = generation;
      setMentionBots(bots);
      if (targetBotId) {
        const next = bots.find((bot) => bot.id === targetBotId);
        // Read the route name from a ref so renaming does not recreate this
        // callback (and restart the SSE subscription that depends on it).
        if (next?.name && next.name !== routeName.current) {
          router.setParams({ name: next.name });
        }
      }
    } catch {
      // Keep the last known roster if refresh fails.
    }
  }, [botId, groupId, router]);

  // Who is in a group, its lead and its creator decide what the thread offers, so they follow
  // the group as it changes, not as it was when the thread opened.
  const groupsRefreshGeneration = useRef(0);
  const refreshGroups = useCallback(async () => {
    const generation = ++groupsRefreshGeneration.current;
    const groups = await listGroups().catch(() => null);
    // Keep the last known groups if a refresh fails or a newer one has started.
    if (groups && generation === groupsRefreshGeneration.current) setMentionGroups(groups);
  }, []);
  const knownPeople = useRef<ReadonlySet<string>>(new Set());
  knownPeople.current = new Set(
    mentionGroups.flatMap((group) => group.people.map((person) => person.userId)),
  );

  useEffect(() => {
    // The opening roster is only what the inbox held: the one loaded after the messages follows.
    if (mentionBots === opening.bots) return;
    if (mentionBots.length === 0) {
      setMentionRoutines([]);
      setMentionConnectors([]);
      return;
    }
    let cancelled = false;
    void loadMentionRoutines(mentionBots, (input) => rpc<Routine[]>("routines/list", input)).then(
      (routines) => {
        if (!cancelled) setMentionRoutines(routines);
      },
    );
    void Promise.all([
      rpc<Connection[]>("connections/list").catch(() => [] as Connection[]),
      rpc<ConnectionCatalogItem[]>("connections/catalog", {}).catch(
        () => [] as ConnectionCatalogItem[],
      ),
    ]).then(([connections, catalog]) => {
      if (cancelled) return;
      const connected = connections.filter((row) => row.status === "connected");
      const options: Array<{
        id: string;
        name: string;
        authStatus: "connected" | "needs_auth";
        connectionId?: string;
      }> = connected.map((row) => ({
        id: row.id,
        name: row.displayName,
        authStatus: "connected" as const,
        connectionId: row.id,
      }));
      for (const item of catalog) {
        if (item.connected || item.noAuth) continue;
        if (
          connected.some(
            (row) =>
              row.provider.toLowerCase() === item.slug.toLowerCase() ||
              row.displayName.toLowerCase() === item.name.toLowerCase(),
          )
        ) {
          continue;
        }
        options.push({
          id: `catalog:${item.connectorId}:${item.slug}`,
          name: item.name,
          authStatus: "needs_auth",
        });
      }
      setMentionConnectors(options);
    });
    return () => {
      cancelled = true;
    };
  }, [mentionBots, opening]);

  function isCurrentTarget(targetBotId: string | undefined, targetGroupId: string | undefined) {
    return activeBotId.current === targetBotId && activeGroupId.current === targetGroupId;
  }

  const workingBotIds = useMemo(
    () => new Set(workingGroupBots.flatMap((bot) => (bot.botId ? [bot.botId] : []))),
    [workingGroupBots],
  );
  const groupMembers = snap?.members ?? currentGroup?.members ?? NO_MEMBERS;
  const groupAvatarItems = useMemo(
    () =>
      groupMembers.map((member) => ({
        identity: member.botId,
        character: member.avatarCharacter,
        working: workingBotIds.has(member.botId),
      })),
    [groupMembers, workingBotIds],
  );
  const groupMemberNames = useMemo(
    () => groupMembers.map((member) => member.name).join(", "),
    [groupMembers],
  );

  const canShare =
    viewer && currentBot && canOpenBotSharing(currentBot, viewer.primaryBotId === botId);
  const botActions = threadBotActions(shared, {
    openSettings: () =>
      router.push({
        pathname: "/bot",
        params: { botId: botId ?? "", tab: "settings" },
      }),
    share: canShare
      ? () => router.push({ pathname: "/bot-share", params: { botId: botId ?? "" } })
      : undefined,
    openComputer: () =>
      router.push({
        pathname: "/computer",
        params: { botId: botId ?? "", name: displayName ?? t("Bot") },
      }),
    clear: () => confirmClearConversation(clearThread),
    archive: () => {
      if (botId) archiveBot(botId, leaveBot);
    },
    remove: () => confirmDeleteBot({ id: botId ?? "", name: displayName || t("Bot") }, leaveBot),
  });

  // `botActions` is rebuilt every render; the header menu keeps stable labels and reads the
  // latest handlers through this ref, so the header effect does not re-run on every render.
  const botActionsRef = useRef(botActions);
  botActionsRef.current = botActions;
  const botMenuActions = useMemo(
    () =>
      botActions.map(
        (action, index): MenuAction => ({
          label: action.label,
          destructive: action.destructive,
          onPress: () => botActionsRef.current[index]?.onPress(),
        }),
      ),
    [t, shared, canShare],
  );

  useFocusEffect(
    useCallback(() => {
      if (!holdsVoice) return;
      coveredTitle.openMenu = () => presentIosActionSheet(botMenuActions, t("Cancel"));
      return () => {
        coveredTitle.openMenu = undefined;
      };
    }, [holdsVoice, botMenuActions, t]),
  );

  const taskRingThread = !inGroup && snap && snap.botId === botId ? snap.threadId : null;
  const taskCount = taskRingThread ? (snap?.backgroundTasks?.length ?? 0) : 0;
  const titleLabel =
    taskCount === 0
      ? displayName || t("Thread")
      : taskCount === 1
        ? t("{name}, 1 task running", { name: displayName || t("Thread") })
        : t("{name}, {count} tasks running", {
            name: displayName || t("Thread"),
            count: taskCount,
          });

  useVoicePlace(holdsVoice);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: displayName || t("Thread"),
      // The system's own back button slides under the pill as the page leaves, and cannot fade.
      unstable_headerLeftItems:
        holdsVoice && (navigation.getState()?.index ?? 0) > 0
          ? () => [
              {
                type: "custom",
                hidesSharedBackground: true,
                element: <VoiceBackButton onPress={() => navigation.goBack()} />,
              },
            ]
          : undefined,
      // The thread runs under the bar, whose buttons take glass on iOS 26; ThreadScrollEdge keeps the title legible.
      // Under Reduce Transparency the bar stays opaque: iOS hides a thread laid under a transparent one.
      headerTransparent: barTransparent,
      headerStyle: { backgroundColor: barTransparent ? "transparent" : tokens.background },
      // Bot actions (bot settings, open computer, clear, archive, delete) live in a menu
      // opened by a long press; a short press opens the bot's page.
      headerTitle: () => {
        const title = (
          <View
            style={{ flexDirection: "row", alignItems: "center", gap: NAME_GAP, flexShrink: 1 }}
          >
            {!inGroup && currentBot ? (
              <BotAvatar
                character={currentBot.avatarCharacter}
                size={AVATAR}
                status={currentBotStatus}
                muted={rosterMuted(currentBot)}
                live
              />
            ) : null}
            {inGroup && groupAvatarItems.length > 0 ? (
              <StackedAvatars
                items={groupAvatarItems}
                size={28}
                pillOverflow
                label={groupMemberNames || undefined}
              />
            ) : null}
            <HeaderName>{displayName || t("Thread")}</HeaderName>
          </View>
        );
        // The ring joins once the thread has loaded: tasks already running then stand open from
        // the first frame, and only those that start later open with the spring.
        const titleWithTasks = taskRingThread ? (
          <View style={{ flexDirection: "row", alignItems: "center", flexShrink: 1 }}>
            {title}
            <BackgroundTaskRing key={taskRingThread} count={taskCount} />
          </View>
        ) : (
          title
        );
        const titleStyle = { alignItems: "center", maxWidth: TITLE } as const;
        // A group has no bot actions: a plain title, so iOS never draws it as a disabled control.
        if (inGroup || !botId) {
          return (
            <YieldsToVoice>
              <View accessible accessibilityLabel={displayName || t("Thread")} style={titleStyle}>
                {title}
              </View>
            </YieldsToVoice>
          );
        }
        return (
          <YieldsToVoice botId={botId}>
            <NativeMenu
              compact
              accessibilityLabel={titleLabel}
              actions={botMenuActions}
              onPrimaryAction={
                shared ? undefined : () => router.push({ pathname: "/bot", params: { botId } })
              }
              onAndroidOpen={() => setBotActionsOpen(true)}
              style={titleStyle}
            >
              {titleWithTasks}
            </NativeMenu>
          </YieldsToVoice>
        );
      },
      headerRight: () =>
        shared ? null : inGroup ? (
          <Pressable
            accessibilityLabel={t("Channel settings")}
            hitSlop={8}
            onPress={() =>
              router.push({
                pathname: "/group-settings",
                params: { groupId: groupId ?? "" },
              })
            }
          >
            <NativeSymbol
              ios="gearshape"
              android="settings-outline"
              size={21}
              color={tokens.foreground}
            />
          </Pressable>
        ) : (
          <Pressable
            accessibilityLabel={t("Open computer")}
            hitSlop={8}
            onPress={() =>
              router.push({
                pathname: "/computer",
                params: { botId: botId ?? "", name: displayName ?? t("Bot") },
              })
            }
          >
            <NativeSymbol
              ios="desktopcomputer"
              android="desktop-outline"
              size={21}
              color={tokens.foreground}
            />
          </Pressable>
        ),
    });
  }, [
    barTransparent,
    botId,
    currentBot,
    currentBotStatus,
    displayName,
    groupAvatarItems,
    groupId,
    groupMemberNames,
    holdsVoice,
    inGroup,
    shared,
    botMenuActions,
    taskCount,
    taskRingThread,
    titleLabel,
    navigation,
    router,
    t,
    tokens,
    colorScheme,
  ]);

  // Back to the root of the tab this conversation was opened in.
  function leaveBot() {
    router.dismissAll();
  }

  function clearThread() {
    if (!botId) return;
    setError(null);
    clearConversation(botId, () => {
      expandedHistoryThread.current = null;
      pinnedAroundRef.current = null;
      historyEpoch.current += 1;
    });
  }

  /** The server answered: the line that said it could not be reached goes by itself. */
  function clearUnreachable() {
    setError((shown) => (shown === t("Oh no, can't reach the server") ? null : shown));
  }

  async function refresh() {
    if (!botId && !groupId) return;
    const targetBotId = botId;
    const targetGroupId = groupId;
    const epoch = historyEpoch.current;
    const next = threadEntriesOf(
      await rpc<MobileThreadResponse>(
        "threads/get",
        targetGroupId ? { groupId: targetGroupId } : { botId: targetBotId! },
      ),
    );
    clearUnreachable();
    if (
      !shouldApplyMobileThreadRefresh({
        requestEpoch: epoch,
        currentEpoch: historyEpoch.current,
        targetBotId,
        targetGroupId,
        activeBotId: activeBotId.current,
        activeGroupId: activeGroupId.current,
      })
    )
      return next;
    setSnap((prev) =>
      mergeMobileSnapshot(prev, next, expandedHistoryThread.current === next.threadId),
    );
    return next;
  }

  async function applyMessageJump(target: { botId?: string; groupId?: string; messageId: string }) {
    const threadTarget = target.groupId ? { groupId: target.groupId } : { botId: target.botId! };
    const epoch = historyEpoch.current;
    jumpGeneration.current += 1;
    const generation = jumpGeneration.current;
    const [response, page] = await Promise.all([
      rpc<MobileThreadResponse>("threads/get", threadTarget),
      rpc<ThreadMessagePage>("threads/messages", {
        ...threadTarget,
        around: { entryId: target.messageId },
      }),
    ]);
    clearUnreachable();
    const snap = threadEntriesOf(response);
    // The epoch check drops a jump that raced a conversation clear (or a bot switch); the
    // generation check drops an older same-thread jump that finished after a newer one.
    if (epoch !== historyEpoch.current || generation !== jumpGeneration.current) return;
    if (target.groupId && activeGroupId.current !== target.groupId) return;
    if (target.botId && activeBotId.current !== target.botId) return;
    const targetInPage = page.entries.some((entry) => entry.id === target.messageId);
    expandedHistoryThread.current = targetInPage ? page.threadId : null;
    pinnedAroundRef.current = targetInPage
      ? { ...threadTarget, messageId: target.messageId, generation }
      : null;
    jumpScrollTarget.current = targetInPage ? target.messageId : null;
    // The page remounts around the target: wait for its own content size, not the previous page's.
    pinnedJump.current.rowId = null;
    pinnedJump.current.content = 0;
    setSnap(targetInPage ? withEntriesAround(snap, page, snap.entries.at(-1)) : snap);
  }

  async function loadOlderMessages() {
    if ((!botId && !groupId) || snap?.olderCursor == null || loadingOlder) return;
    loadingOlderContent.current = true;
    setLoadingOlder(true);
    const epoch = historyEpoch.current;
    try {
      const page = await rpc<ThreadMessagePage>("threads/messages", {
        ...(groupId ? { groupId } : { botId: botId! }),
        before: snap.olderCursor,
      });
      if (epoch !== historyEpoch.current) {
        loadingOlderContent.current = false;
        return;
      }
      expandedHistoryThread.current = page.threadId;
      setSnap((prev) => withOlderPage(prev, page));
    } catch (err) {
      loadingOlderContent.current = false;
      setError(failureText(err, t("Could not load earlier messages")));
    } finally {
      setLoadingOlder(false);
    }
  }

  const markReadIfVisible = useCallback(() => {
    if (AppState.currentState !== "active" || !navigation.isFocused()) return;
    const target = groupId ?? botId;
    if (!target || readVisibleTarget.current === target) return;
    readVisibleTarget.current = target;
    if (activeThreadId.current) {
      void dismissThreadNotifications({
        threadId: activeThreadId.current,
      }).catch(() => undefined);
    }
    void rpc("threads/markRead", groupId ? { groupId } : { botId: botId! }).then(
      () => inboxNow().loadBots(),
      () => {
        if (readVisibleTarget.current === target) readVisibleTarget.current = null;
      },
    );
  }, [botId, groupId, inboxNow, navigation]);

  useEffect(() => {
    if (!notificationThreadId || AppState.currentState !== "active" || !navigation.isFocused())
      return;
    void setOpenNotificationThread({
      botId,
      threadId: notificationThreadId,
    }).catch(() => undefined);
    void dismissThreadNotifications({ threadId: notificationThreadId }).catch(() => undefined);
  }, [botId, navigation, notificationThreadId]);

  // Covers returning from a pushed screen; the AppState listener covers returning from background.
  useFocusEffect(
    useCallback(() => {
      if (botId) void saveLastBotId(botId).catch(() => undefined);
      if (AppState.currentState === "active" && notificationThreadId) {
        void setOpenNotificationThread({
          botId,
          threadId: notificationThreadId,
        }).catch(() => undefined);
      }
      return () => {
        void setOpenNotificationThread(null).catch(() => undefined);
      };
    }, [botId, notificationThreadId]),
  );

  useFocusEffect(
    useCallback(() => {
      if (!threadSettled) return;
      void refreshMentionBots();
      void refreshGroups();
      markReadIfVisible();
      return () => {
        readVisibleTarget.current = null;
      };
    }, [threadSettled, markReadIfVisible, refreshMentionBots, refreshGroups]),
  );

  useEffect(() => {
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        // Safety net: the attach sheet can only close
        // itself while its host screen is in the foreground.
        setAttachSheetOpen(false);
        if (!navigation.isFocused() || !notificationThreadId) return;
        void setOpenNotificationThread({
          botId,
          threadId: notificationThreadId,
        }).catch(() => undefined);
        markReadIfVisible();
        return;
      }
      void setOpenNotificationThread(null).catch(() => undefined);
    });
    return () => appState.remove();
  }, [botId, markReadIfVisible, navigation, notificationThreadId]);

  useEffect(() => {
    if (!botId && !groupId) return;
    if (!messageId) {
      pinnedAroundRef.current = null;
      jumpScrollTarget.current = null;
    }
    expandedHistoryThread.current = null;
    historyEpoch.current += 1;
    const abort = new AbortController();
    void (async () => {
      // Pending search jumps load the around-page separately, and say themselves what failed;
      // avoid replacing it with latest.
      const next = messageId
        ? await rpc<MobileThreadResponse>(
            "threads/get",
            groupId ? { groupId } : { botId: botId! },
          ).catch(() => null)
        : await refresh().catch((err: Error) => {
            setError(failureText(err, t("Oh no, can't reach the server")));
            return null;
          });
      if (abort.signal.aborted) return;
      // A jump settles with its own page, below.
      if (!messageId) setSettledThread(groupId ?? botId ?? null);
      let cursor = next?.cursor ?? -1;
      let retryMs = 250;
      while (!abort.signal.aborted) {
        try {
          await subscribeThread(
            groupId ? { groupId } : { botId: botId! },
            cursor,
            (event) => {
              cursor = Math.max(cursor, event.seq);
              retryMs = 250;
              const appended = appendedEntries(event);
              if (
                appended.some(
                  (entry) =>
                    entry.type === "home_widget.deleted" ||
                    (entry.type === "assistant.text" &&
                      entry.payload.blocks.some(
                        (block) => block.kind === "widget" && block.homeWidgetId,
                      )),
                )
              ) {
                void refreshHomeWidgetLibrary();
                void refreshHomeWidgets();
              }
              if (appended.some((entry) => entry.type === "clear")) {
                expandedHistoryThread.current = null;
                pinnedAroundRef.current = null;
                historyEpoch.current += 1;
              }
              setSnap((prev) => applyMobileThreadEvent(prev, event));
              if (event.type === "bot.updated") {
                void refreshMentionBots();
                void refreshGroups();
              }
              // Someone writing who was not in the group when it loaded has joined it since.
              if (
                groupId &&
                appended.some(
                  (entry) =>
                    entry.type === "user.message" &&
                    entry.payload.authorId !== undefined &&
                    !knownPeople.current.has(entry.payload.authorId),
                )
              ) {
                void refreshGroups();
              }
              if (
                bringsBotReply(event) ||
                appended.some(
                  (entry) =>
                    entry.type === "bot.message.received" ||
                    entry.type === "bot.message.sent" ||
                    entry.type === "handoff" ||
                    (groupId && entry.type === "user.message"),
                )
              ) {
                readVisibleTarget.current = null;
                markReadIfVisible();
              }
              if (isRunTerminalEvent(event)) {
                if (botId) noteBotRunEnded(botId);
                void refreshMentionBots();
                if (groupId) void refreshGroups();
                if (!jumpScrollTarget.current && !expandedHistoryThread.current) {
                  void refresh().catch(() => undefined);
                }
              }
            },
            abort.signal,
          );
        } catch {
          // A full refresh reconciles visible state; the event cursor still resumes without gaps.
        }
        if (abort.signal.aborted) break;
        if (!jumpScrollTarget.current && !expandedHistoryThread.current) {
          await refresh().catch(() => undefined);
        }
        await abortableDelay(retryMs, abort.signal);
        retryMs = Math.min(retryMs * 2, 5_000);
      }
    })();
    return () => {
      abort.abort();
    };
  }, [botId, groupId, messageId, markReadIfVisible, refreshMentionBots, refreshGroups]);

  useEffect(() => {
    if (!botId && !groupId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (
        AppState.currentState === "active" &&
        navigation.isFocused() &&
        !jumpScrollTarget.current &&
        !expandedHistoryThread.current
      ) {
        await refresh().catch(() => undefined);
      }
      if (!cancelled) {
        timer = setTimeout(() => void tick(), threadRefreshDelayMs(snap?.run?.status));
      }
    };
    timer = setTimeout(() => void tick(), threadRefreshDelayMs(snap?.run?.status));
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [botId, groupId, navigation, snap?.run?.status]);

  useEffect(() => {
    if ((!botId && !groupId) || !messageId) return;
    let left = false;
    void applyMessageJump(groupId ? { groupId, messageId } : { botId: botId!, messageId })
      .catch((err) => {
        setError(failureText(err, t("Could not open message")));
      })
      .finally(() => {
        if (!left) setSettledThread(groupId ?? botId ?? null);
      });
    return () => {
      left = true;
    };
  }, [botId, groupId, messageId, jumpId]);

  useEffect(() => {
    setPendingAttachments((current) => attachmentsForThread(current, threadKey));
    setReplyTarget(null);
    setRewindTarget(null);
    if (messageSheetOwner.current) closeSheet(messageSheetOwner.current);
    messageSheetOwner.current = null;
    setRewindArtifactIds([]);
    setAttachmentNotice(null);
    setError(null);
  }, [threadKey]);

  const pinnedMessageId = pinnedAroundRef.current?.messageId;
  // A drawing can open another version in this same chat. Wait for its own page, even
  // when the thread had already settled, then consume the edit so it can be used again.
  useEffect(() => {
    if (!threadSettled || !editWidget) return;
    if (messageId) {
      if (pinnedMessageId !== messageId) return;
      const message = repliedMessage(messageId as EntryId);
      if (
        !message?.blocks.some(
          (block) =>
            block.kind === "widget" && block.homeWidgetId && block.artifactId === editWidget,
        )
      )
        return;
      setReplyTarget({ message, messageId: messageId as EntryId, artifactId: editWidget });
    }
    cancelRewind();
    composer.current?.prefill(messageId ? "" : editWidget);
    router.setParams({ editWidget: undefined });
  }, [threadSettled, editWidget, messageId, pinnedMessageId, router]);

  function cancelRewind() {
    setRewindTarget(null);
    setRewindArtifactIds([]);
  }

  function startReply(message: MobileMessage, messageId: EntryId) {
    cancelRewind();
    setReplyTarget({ message, messageId });
  }

  function startRewind(message: MobileMessage) {
    setReplyTarget(null);
    setRewindTarget(message);
    setRewindArtifactIds(
      message.blocks.flatMap((block) =>
        block.kind === "image" || block.kind === "file" ? [block.artifactId] : [],
      ),
    );
    const text = message.blocks
      .flatMap((block) => (block.kind === "text" && block.text ? [block.text] : []))
      .join("\n");
    composer.current?.load(text);
  }

  function runSlashAction(action: SlashActionId) {
    if (action === "chat-settings") {
      if (inGroup && groupId) {
        router.push({ pathname: "/group-settings", params: { groupId } });
      } else if (botId) {
        router.push({ pathname: "/bot", params: { botId, tab: "settings" } });
      }
      return;
    }
    router.push(action === "settings-usage" ? "/usage" : "/account");
  }

  // Stop contour colour: the answering bot's own identity colour in a 1:1
  // thread. A group (several bots may be working), an unknown colour, or one
  // that would vanish into the page (near-black on dark, white on light) dims
  // to `foreground`.
  const stopContourColor =
    (!inGroup && botAccentOn(currentBot?.color, resolveMobileAppearance())) ||
    hexWithAlpha(tokens.foreground, 0.45);

  async function send(input: {
    content: () => ComposerContent;
    clear: () => void;
    restore: (content: ComposerContent) => void;
  }) {
    const botTarget = botId;
    const groupTarget = groupId;
    if ((!botTarget && !groupTarget) || sending) return;
    const originThreadKey = groupTarget ?? botTarget;
    const attachments = attachmentsForThread(pendingAttachments, originThreadKey);
    const content = input.content();
    const plan = resolveComposerSendPlan({
      text: serializeComposerPrompt(
        content.draft,
        skillInDraft(content.draft, content.selectedSkill),
      ),
      mentions: mentionsInDraft(content.draft, content.selectedMentions),
      hasAttachments: attachments.length > 0 || rewindArtifactIds.length > 0,
    });
    if (plan.isNoOp) return;
    const trimmed = plan.trimmed;

    // 7a / M2: snapshot the composer as it stands at the tap, then clear it
    // immediately — restored below if the send fails, except a rewind the
    // server already applied (`rewindApplied`), which stays applied, and
    // attachments already uploaded (unchanged behaviour: they upload again on
    // a retry, same as before this feature).
    const withoutLinkPreview = content.withoutLinkPreview;
    const composerSnapshot = {
      pendingAttachments: attachments,
      replyTarget,
      rewindTarget,
      rewindArtifactIds,
    };
    const clearOriginComposer = () => {
      setPendingAttachments((current) =>
        current.filter((attachment) => attachment.threadKey !== originThreadKey),
      );
      input.clear();
      setReplyTarget(null);
      setRewindTarget(null);
      setRewindArtifactIds([]);
      setAttachmentNotice(null);
    };
    clearOriginComposer();
    let rewindApplied = false;
    // Once the server has the message (or the routine runs), a later failure
    // (a refresh) must not put it back in the composer to be sent twice.
    let delivered = false;

    setSending(true);
    setError(null);
    try {
      if (plan.shouldRunRoutines) {
        const sendNonce = newClientNonce();
        await Promise.all(
          plan.routineIds.map((routineId) =>
            rpc("routines/testRun", {
              routineId,
              clientNonce: `routine-mention:${sendNonce}:${routineId}`,
            }),
          ),
        );
      }
      if (!plan.shouldSend) {
        delivered = true;
        if (isCurrentTarget(botTarget, groupTarget)) {
          await refresh();
        }
        return;
      }
      const artifactIds: string[] = composerSnapshot.rewindTarget
        ? [...composerSnapshot.rewindArtifactIds]
        : [];
      for (const pending of composerSnapshot.pendingAttachments) {
        const artifact = await rpc<{ id: string }>("artifacts/create", {
          ...(groupTarget ? { groupId: groupTarget } : { botId: botTarget! }),
          name: pending.name,
          mimeType: pending.mimeType,
          contentBase64: pending.contentBase64,
        });
        artifactIds.push(artifact.id);
      }
      // Truncation happens here rather than on Edit, so backing out costs nothing.
      if (composerSnapshot.rewindTarget) {
        await rpc("threads/rewind", {
          ...(groupTarget ? { groupId: groupTarget } : { botId: botTarget! }),
          messageId: composerSnapshot.rewindTarget.id,
        });
        rewindApplied = true;
      }
      const clientNonce = newClientNonce();
      const replaced = editedWaitingDraft(view, draftEdit);
      await rpc(
        "threads/send",
        groupTarget
          ? {
              groupId: groupTarget,
              clientNonce,
              text: trimmed || undefined,
              mentions: plan.mentionPayload.length ? plan.mentionPayload : undefined,
              artifactIds: artifactIds.length ? artifactIds : undefined,
              replyToMessageId: composerSnapshot.replyTarget?.messageId,
              linkPreview: withoutLinkPreview ? (false as const) : undefined,
              draft: replaced?.draft,
            }
          : {
              botId: botTarget!,
              clientNonce,
              text: trimmed || undefined,
              mentions: plan.mentionPayload.length ? plan.mentionPayload : undefined,
              artifactIds: artifactIds.length ? artifactIds : undefined,
              replyToMessageId: composerSnapshot.replyTarget?.messageId,
              linkPreview: withoutLinkPreview ? (false as const) : undefined,
              draft: replaced?.draft,
            },
      );
      delivered = true;
      if (botTarget) dropVoiceLine(botTarget);
      if (replaced) dropDraftEdit(replaced.itemId);
      void loadSessionToken()
        .then((token) => resumeLiveNotifications(currentApiBase(), token, selectedSpaceId() ?? ""))
        .catch(() => undefined);
      if (isCurrentTarget(botTarget, groupTarget)) {
        // A delivered reply leaves the around-page. The inverted live list mounts at the latest message.
        if (pinnedAroundRef.current) {
          pinnedAroundRef.current = null;
          jumpScrollTarget.current = null;
          expandedHistoryThread.current = null;
          scrollBehavior.current.jumpToLatest();
          setThreadScrollState(scrollBehavior.current.state());
          router.setParams({ messageId: undefined, jumpId: undefined });
        }
        await refresh();
      }
    } catch (err) {
      // 7a: restore the snapshot — an already-applied rewind stays applied,
      // and a rewind that never reached the server comes back so the person
      // doesn't lose their edit target on a retry. Attachments carry their
      // own thread key; the rest is the screen's single composer, so it only
      // comes back if the person is still on the thread they sent from.
      if (!delivered) {
        if (composerSnapshot.pendingAttachments.length) {
          setPendingAttachments((current) => [...current, ...composerSnapshot.pendingAttachments]);
        }
        if (isCurrentTarget(botTarget, groupTarget)) {
          input.restore(content);
          setReplyTarget(composerSnapshot.replyTarget);
          if (!rewindApplied) {
            setRewindTarget(composerSnapshot.rewindTarget);
            setRewindArtifactIds(composerSnapshot.rewindArtifactIds);
          }
          setError(failureText(err, t("Argh, your message didn't send")));
        }
      }
    } finally {
      setSending(false);
    }
  }

  async function stop() {
    const targetBotId = botId;
    const targetGroupId = groupId;
    if ((!targetBotId && !targetGroupId) || sending) return;
    setSending(true);
    setError(null);
    try {
      await rpc(
        "threads/stop",
        targetGroupId ? { groupId: targetGroupId } : { botId: targetBotId! },
      );
    } catch (err) {
      if (isCurrentTarget(targetBotId, targetGroupId)) {
        setError(failureText(err, t("Failed to stop work")));
      }
      setSending(false);
      return;
    }
    try {
      await refresh();
    } catch (err) {
      if (isCurrentTarget(targetBotId, targetGroupId)) {
        setError(failureText(err, t("Work stopped, but the thread could not refresh")));
      }
    } finally {
      setSending(false);
    }
  }

  const answerCard = useCallback(
    async (card: CardTarget, answer: string, edits?: CardEdits) => {
      const targetBotId = botId;
      const targetGroupId = groupId;
      if (!targetBotId && !targetGroupId) return;
      try {
        await rpc("threads/answer", {
          ...(targetGroupId ? { groupId: targetGroupId } : { botId: targetBotId! }),
          runId: card.runId,
          messageId: card.entryId,
          answer,
          ...(edits ? { edits } : {}),
        });
      } catch (error) {
        // A refused edit may mean the card was answered meanwhile: reload so the sheet
        // can close on a card that is no longer answerable.
        if (edits && isCurrentTarget(targetBotId, targetGroupId)) {
          await refresh().catch(() => undefined);
        }
        throw error;
      }
      // The answer is accepted: a failed reload must not read as a failed answer.
      if (isCurrentTarget(targetBotId, targetGroupId)) await refresh().catch(() => undefined);
    },
    [botId, groupId],
  );
  const answerMessage = useCallback(
    async (item: { id: string }, answer: string, edits?: CardEdits) => {
      const target = waitingAnswerTarget(waitingRef.current, item.id);
      if (target) await answerCard(target, answer, edits);
    },
    [answerCard],
  );

  const openBot = useCallback(
    (id: string, botName: string) =>
      openChat({
        pathname: "/thread",
        params: { botId: id, name: botName },
      }),
    [],
  );
  const openComputerFromCard = useCallback(
    (id: string) =>
      router.push({
        pathname: "/computer",
        params: {
          botId: id,
          name:
            snap?.members?.find((member) => member.botId === id)?.name ?? displayName ?? t("Bot"),
          // Your own run's screen on a bot shared with you, here or in a group: the computer
          // stays its owner's.
          ...(sharedWithMe(mentionBots.find((bot) => bot.id === id)) ? { shared: "1" } : {}),
        },
      }),
    [router, snap?.members, displayName, t, mentionBots],
  );

  const speak = useCallback(
    (message: MobileMessage) =>
      void speakMessage(
        (message.role === "bot" ? message.botId : botId) ?? snap?.members?.[0]?.botId ?? "",
        message,
      ).catch((err) => Alert.alert(t("Could not speak"), failureText(err, t("Try again.")))),
    [botId, snap?.members],
  );

  const attachActions: MenuAction[] = [
    {
      label: t("Photo library"),
      systemImage: "photo.on.rectangle",
      onPress: () => void addAttachments(pickFromLibrary),
    },
    { label: t("Camera"), systemImage: "camera", onPress: () => void addAttachments(takePhoto) },
    { label: t("File"), systemImage: "doc", onPress: () => void addAttachments(pickDocuments) },
  ];

  function showAttachMenu() {
    presentAttachSheet({
      title: t("Attach"),
      cancel: t("Cancel"),
      onOpenChange: setAttachSheetOpen,
      options: attachActions.map(({ label, onPress }) => ({ text: label, onPress })),
    });
  }

  async function addAttachments(
    picker: (existingCount: number) => Promise<{
      attachments: PickedAttachment[];
      skipped: Array<{ name: string; reason: string }>;
    }>,
  ) {
    const targetKey = groupId ?? botId;
    if (!targetKey) return;
    const result = await picker(activePendingAttachments.length);
    if ((groupId ?? botId) !== targetKey) return;
    if (result.attachments.length) {
      setPendingAttachments((current) => {
        // Another paste may have filled the last slot while the images were loading.
        const remaining = ATTACHMENT_MAX_COUNT - attachmentsForThread(current, targetKey).length;
        if (remaining <= 0) return current;
        return [
          ...current,
          ...result.attachments.slice(0, remaining).map((attachment) => ({
            ...attachment,
            threadKey: targetKey,
          })),
        ];
      });
    }
    setAttachmentNotice(
      result.skipped.length
        ? t("Skipped {items}", {
            items: result.skipped.map((item) => formatAttachmentSkip(item)).join(", "),
          })
        : null,
    );
  }

  const answerableAskMessageId = waiting?.itemId ?? null;
  // The edit sheet lives only while its card can still be answered.
  useEffect(() => {
    syncSpawnBotEdit(answerableAskMessageId);
    if (threadKey) syncDraftEdit(threadKey, answerableAskMessageId);
  }, [threadKey, answerableAskMessageId]);
  const backgroundTasks = inGroup ? undefined : snap?.backgroundTasks;
  // Rows change with every streamed chunk: a message keeps the task array it had while its tasks
  // are the same, so its memoized bubble does not redraw for text arriving elsewhere.
  const heldTaskLines = useRef(NO_TASK_LINES);
  const tasksByMessage = useMemo(() => {
    const held = heldTaskLines.current;
    const placed = backgroundTasks?.length
      ? backgroundTasksByMessage(
          backgroundTasks,
          rows.flatMap((row) => (row.item.kind === "message" ? [row.item] : [])),
        )
      : NO_TASK_LINES;
    const kept = new Map(
      [...placed].map(([id, tasks]) => {
        const before = held.get(id);
        const same =
          before?.length === tasks.length &&
          before.every((task, index) => task.runId === tasks[index]?.runId);
        return [id, same ? before : tasks] as const;
      }),
    );
    const unchanged =
      kept.size === held.size && [...kept].every(([id, tasks]) => held.get(id) === tasks);
    heldTaskLines.current = unchanged ? held : kept;
    return heldTaskLines.current;
  }, [backgroundTasks, rows]);
  const listExtraData = useMemo(
    () => ({ answerableAskMessageId, viewerUserId, tasksByMessage }),
    [answerableAskMessageId, viewerUserId, tasksByMessage],
  );
  const liveRows = useMemo(() => [...rows].reverse(), [rows]);
  // While the page slides in, only what fits the screen; the rest joins above it once it is there.
  const shownRows = useMemo(
    () => (pageOpened ? liveRows : liveRows.slice(0, openingRowCount(liveRows, windowHeight))),
    [liveRows, pageOpened, windowHeight],
  );
  const pinnedTarget = pinnedAroundRef.current;
  const showPinnedPage = Boolean(
    messageId &&
      (jumpScrollTarget.current ||
        (pinnedTarget &&
          ((pinnedTarget.botId && pinnedTarget.botId === botId) ||
            (pinnedTarget.groupId && pinnedTarget.groupId === groupId)))),
  );
  pinnedPageShowing.current = showPinnedPage;
  const voiceEnd = useVoiceLine();
  const voiceLine = voiceEnd && voiceEnd.botId === botId ? voiceLineCopy(voiceEnd) : undefined;
  const voiceCompany = useVoiceNotice({
    botId,
    userId: viewerUserId,
    entries: snap?.entries,
    atEnd: !showPinnedPage,
  });

  // MA-1: only a genuinely new message animates. "Load earlier" and the
  // pinned/jump page (its own ScrollView never reads `newMessageIds`) are
  // folded in as seeded — learned, but never reported as new — so returning
  // to the live list doesn't mistake them for arrivals either. Keyed on the
  // loaded snapshot's thread, not the route: the screen mounts (or switches
  // bot) before that thread's messages load, and seeding then would make
  // every message already there play its entrance.
  const arrivals = useMemo(
    () =>
      rows.flatMap(({ item, imageStack }) => [
        {
          id: item.id,
          createdAt: item.ts,
          ...(item.kind === "message" && item.role === "bot" && item.runId
            ? { runId: item.runId }
            : {}),
        },
        // An image joining a stack draws no row of its own: its arrival is the stack's.
        ...(imageStack && imageStack.front.item.id !== item.id
          ? [{ id: imageStack.front.item.id, createdAt: imageStack.front.item.ts }]
          : []),
      ]),
    [rows],
  );
  const newMessageIds = useMessageArrivals(snap?.threadId, arrivals, {
    seed: loadingOlderContent.current || showPinnedPage,
  });
  // Read out once, when it happens: the line itself is silent. Leaving a page of history brings back
  // the end of the thread as new rows, so an older failure among them is not news.
  const announcedFailure = useRef<string | null>(null);
  useEffect(() => {
    const item = rows.findLast((row) => row.item.kind === "failure" && !row.settled)?.item;
    if (item?.kind !== "failure" || !newMessageIds.has(item.id)) return;
    if (announcedFailure.current === item.id) return;
    announcedFailure.current = item.id;
    if (Date.now() - Date.parse(item.ts) > 60_000) return;
    if (AppState.currentState !== "active" || !navigation.isFocused()) return;
    const sentence = runFailureSentence(item.failure);
    const author = groupId ? memberName(snap?.members, item.botId) : undefined;
    AccessibilityInfo.announceForAccessibility(author ? `${author}: ${sentence}` : sentence);
  }, [rows, newMessageIds, groupId, snap?.members, navigation]);
  const arrivalStaggerMs = useMemo(
    () => messageArrivalStaggerMs(arrivals.filter((arrival) => newMessageIds.has(arrival.id))),
    [arrivals, newMessageIds],
  );
  const reactions = useMemo(
    () =>
      new Map(
        rows.flatMap((row) =>
          row.reactions.length > 0 ? [[row.item.id, new Map(row.reactions)] as const] : [],
        ),
      ),
    [rows],
  );
  // 7d: a reaction pill pops on appearing or its count rising, never on mount alone.
  const poppedReactionKeys = useReactionPops(threadKey, reactions);
  const labelOptions = { locale: dateLocaleForUi(), today: t("Today"), yesterday: t("Yesterday") };
  const jumpRowId = jumpScrollTarget.current ? view.rowOf.get(jumpScrollTarget.current) : undefined;

  function performScroll(action: ThreadScrollAction) {
    if (!action || showPinnedPage) return;
    scroll.current?.scrollToOffset({
      offset: 0,
      animated: action === "smooth" && !reducedMotion,
    });
  }

  // The composer floats over the thread's end: when it grows, keep the latest message above it,
  // as the typing bubble does (the list otherwise holds its visible position).
  function resizeComposer(height: number) {
    composerHeightRef.current = height;
    performScroll(scrollBehavior.current.onTailChanged());
  }

  contentChanged.current = () => {
    const blocked = Boolean(
      jumpScrollTarget.current ||
        (pinnedAroundRef.current &&
          ((pinnedAroundRef.current.botId && pinnedAroundRef.current.botId === botId) ||
            (pinnedAroundRef.current.groupId && pinnedAroundRef.current.groupId === groupId))) ||
        expandedHistoryThread.current === snap?.threadId,
    );
    performScroll(scrollBehavior.current.onContentChanged(blocked, latestMessageId));
    setThreadScrollState(scrollBehavior.current.state());
  };

  function updateUserScroll(event: NativeSyntheticEvent<NativeScrollEvent>) {
    listOffset.current = event.nativeEvent.contentOffset.y;
    // Inverted FlatList: contentOffset.y is distance from the latest messages.
    setThreadScrollState(
      scrollBehavior.current.onUserScroll(Math.max(0, event.nativeEvent.contentOffset.y)),
    );
  }

  async function reactToMessage(messageId: EntryId, reaction: MessageReaction) {
    const targetBotId = botId;
    const targetGroupId = groupId;
    if (!targetBotId && !targetGroupId) return;
    try {
      await rpc("threads/react", {
        ...(targetGroupId ? { groupId: targetGroupId } : { botId: targetBotId! }),
        messageId,
        reaction,
        clientNonce: newClientNonce(),
      });
      // 7d: a success haptic for *my* reaction only, never for one received
      // in real time from someone else, and never on a failed call.
      successHaptic();
    } catch (err) {
      if (!isCurrentTarget(targetBotId, targetGroupId)) return;
      setError(failureText(err, t("Could not update reaction")));
    }
  }

  async function removeLinkPreview(message: MobileMessage) {
    const messageId = view.rows.find((row) => row.item.id === message.id)?.previewMessageId;
    if (!messageId) return;
    const targetBotId = botId;
    const targetGroupId = groupId;
    try {
      await rpc("messages/removeLinkPreview", { messageId });
    } catch (err) {
      if (!isCurrentTarget(targetBotId, targetGroupId)) return;
      setError(failureText(err, t("Could not save")));
    }
  }

  function messageActionGroups(
    message: MobileMessage,
    messageId: EntryId | undefined,
  ): MessageSheetAction[][] {
    const text = copyableMobileMessageText(message);
    return [
      [
        ...(messageId
          ? [
              {
                name: "reply",
                text: t("Reply"),
                icon: { ios: "arrowshape.turn.up.left", android: "arrow-undo-outline" } as const,
                onPress: () => startReply(message, messageId),
              },
            ]
          : []),
        ...(message.role === "user" && !message.agent && !sharedHistory
          ? [
              {
                name: "rewind",
                text: "Edit and resend",
                icon: { ios: "pencil", android: "create-outline" } as const,
                onPress: () => startRewind(message),
              },
            ]
          : []),
        ...(voiceId === undefined && message.role === "bot" && blockText(message)
          ? [
              {
                name: "speak",
                text: t("Speak message"),
                icon: { ios: "speaker.wave.2", android: "volume-high-outline" } as const,
                onPress: () => void speak(message),
              },
            ]
          : []),
      ],
      [
        ...(text
          ? [
              {
                name: "copy",
                text: t("Copy"),
                icon: { ios: "doc.on.doc", android: "copy-outline" } as const,
                onPress: () => void Clipboard.setStringAsync(text).catch(() => undefined),
              },
            ]
          : []),
        // A link's preview is its author's to remove.
        ...(linkPreviewCardOf(message) && !messagePerson(message)
          ? [
              {
                name: "removeLinkPreview",
                text: t("Remove preview"),
                icon: { ios: "eye.slash", android: "eye-off-outline" } as const,
                onPress: () => void removeLinkPreview(message),
              },
            ]
          : []),
      ],
    ];
  }

  /** The same actions for assistive tech, which has no long press. */
  function messageActions(message: MobileMessage, messageId: EntryId | undefined) {
    const [primary = [], rest = []] = messageActionGroups(message, messageId);
    return [
      primary[0],
      ...(messageId && canReactToThreadMessage(message)
        ? [
            {
              name: "react",
              text: t("React"),
              onPress: () => showMessageActions(message, messageId),
            },
          ]
        : []),
      ...primary.slice(1),
      ...rest,
      ...(copyableMobileMessageText(message)
        ? [
            {
              name: "select",
              text: t("Select text"),
              onPress: () => showMessageActions(message, messageId, "text"),
            },
          ]
        : []),
    ].filter((action) => action !== undefined);
  }

  function showMessageActions(
    message: MobileMessage,
    messageId: EntryId | undefined,
    mode: "actions" | "text" = "actions",
  ) {
    if (mode === "actions") selectionHaptic();
    const owner = `thread:${threadKey}`;
    messageSheetOwner.current = owner;
    openSheet(
      router,
      (close) => (
        <MessageActionsSheet
          initialMode={mode}
          reactions={
            messageId && canReactToThreadMessage(message)
              ? MESSAGE_REACTIONS.map((emoji) => ({
                  emoji,
                  onPress: () => void reactToMessage(messageId, emoji),
                }))
              : []
          }
          groups={messageActionGroups(message, messageId)}
          text={copyableMobileMessageText(message)}
          close={close}
        />
      ),
      { owner, background: tokens.popover },
    );
  }

  // One props object per message whose handlers reach the latest render, so
  // `MessageBubble` can skip re-rendering while the thread scrolls or the
  // composer changes. Rebuilt with the language, its labels being translated, and with who reads a
  // group and who is in it, which decide its actions.
  const latestActions = useRef({ messageActions, showMessageActions });
  latestActions.current = { messageActions, showMessageActions };
  const actionPropsCache = useMemo(
    () =>
      new WeakMap<MobileMessage, { messageId: EntryId | undefined; props: MessageActionProps }>(),
    [locale, viewerUserId, creatorId, sharedHistory],
  );
  // One message per routine item, so its action props stay cached and `ItemRow` skips re-renders.
  const routineMessages = useMemo(() => new WeakMap<RoutineItem, MobileMessage>(), []);
  function messageActionProps(
    message: MobileMessage,
    messageId: EntryId | undefined,
  ): MessageActionProps {
    const cached = actionPropsCache.get(message);
    if (cached && cached.messageId === messageId) return cached.props;
    const props: MessageActionProps = {
      onLongPress: () => latestActions.current.showMessageActions(message, messageId),
      accessibilityActions: messageActions(message, messageId).map((action) => ({
        name: action.name,
        label: action.text,
      })),
      onAccessibilityAction: (event) => {
        latestActions.current
          .messageActions(message, messageId)
          .find((action) => action.name === event.nativeEvent.actionName)
          ?.onPress();
      },
    };
    actionPropsCache.set(message, { messageId, props });
    return props;
  }

  /** Name and character of the bot behind a message: the group roster
   * first, the bot list second, the route name last. */
  function messageBot(id: string | undefined) {
    const member = snap?.members?.find((candidate) => candidate.botId === id);
    const bot =
      mentionBots.find((candidate) => candidate.id === id) ??
      snap?.authorBots?.find((candidate) => candidate.botId === id);
    return {
      name: member?.name ?? bot?.name ?? displayName ?? t("Bot"),
      avatarCharacter: member ? member.avatarCharacter : bot?.avatarCharacter,
    };
  }

  /** Another person of the group behind a message; your own messages and bots' have none. */
  function messagePerson(message: MobileMessage): GroupPerson | undefined {
    const authorId = message.role === "user" ? (message.authorId ?? creatorId) : undefined;
    if (!authorId || !viewerUserId || authorId === viewerUserId) return undefined;
    return (
      snap?.people?.find((candidate) => candidate.userId === authorId) ?? {
        userId: authorId,
        name: "",
        image: null,
      }
    );
  }

  function gapBeforeRow(row: ThreadRow, previous: ThreadRow | undefined): number {
    if (previous && isAsideItem(row.item, showSteps) && isAsideItem(previous.item, showSteps)) {
      return 0;
    }
    if (row.chained) return 0;
    if (row.cutsReply) return WITHIN_GROUP_GAP;
    return row.firstOfGroup ? GROUP_GAP : WITHIN_GROUP_GAP;
  }

  function repliedMessage(entryId: EntryId): MobileMessage | undefined {
    const rowId = view.rowOf.get(entryId);
    const row = rowId === undefined ? undefined : rows[rowIndex.get(rowId) ?? -1];
    const item =
      row?.imageStack?.front.messageId === entryId ? row.imageStack.front.item : row?.item;
    if (item?.kind === "message") return item;
    return row ? routineMessage(row) : undefined;
  }

  // Scrolls to the held row once `pinnedJumpOffset` has all it needs.
  function scrollToPinnedTarget() {
    if (!pinnedJump.current.rowId) return;
    const y = pinnedJumpOffset(pinnedJump.current, composerHeightRef.current, topRoom);
    if (y === null) return;
    // Only the first move animates; later ones keep the row still while what is above it grows.
    const animated = Boolean(jumpScrollTarget.current) && !reducedMotion;
    jumpScrollTarget.current = null;
    requestAnimationFrame(() => pinnedScroll.current?.scrollTo({ y, animated }));
  }

  function renderRow(row: ThreadRow, options?: { enableJump?: boolean; previous?: ThreadRow }) {
    const { item } = row;
    const marker = row.marker
      ? threadTimeMarkerLabel(row.marker.at, { ...labelOptions, withTime: row.marker.withTime })
      : "";
    const isNew = Boolean(!options?.enableJump && newMessageIds.has(item.id));
    const rewound = rewindIndex >= 0 && (rowIndex.get(item.id) ?? -1) >= rewindIndex;
    const origin = originSession(item);
    return (
      <View
        key={item.id}
        onLayout={
          options?.enableJump
            ? (event) => {
                if (jumpRowId !== item.id && pinnedJump.current.rowId !== item.id) return;
                pinnedJump.current.rowId = item.id;
                pinnedJump.current.rowY = event.nativeEvent.layout.y;
                pinnedJump.current.rowHeight = event.nativeEvent.layout.height;
                scrollToPinnedTarget();
              }
            : undefined
        }
        style={{
          marginTop: Math.max(marker ? GROUP_GAP : 0, gapBeforeRow(row, options?.previous)),
        }}
      >
        {marker ? (
          <Text
            style={{
              alignSelf: "center",
              marginBottom: GROUP_GAP,
              color: tokens.mutedForeground,
              ...nativeTextStyle("label"),
            }}
          >
            {marker}
          </Text>
        ) : null}
        <View style={{ opacity: rewound ? 0.4 : 1 }}>
          {origin ? (
            <OriginLabel
              session={{ title: origin.title, load: () => sessionEntries(origin.sessionId) }}
              alignEnd={item.kind === "message" && item.role === "user"}
              botId={botId ?? snap?.members?.[0]?.botId ?? ""}
              groupId={groupId}
              bots={mentionBots}
              members={snap?.members}
            />
          ) : null}
          {item.kind === "message" ? (
            renderMessage(row, item, isNew, options?.enableJump)
          ) : (
            <>
              <ItemRow
                row={row}
                botId={botId ?? snap?.members?.[0]?.botId ?? ""}
                groupId={groupId}
                botName={displayName}
                bots={mentionBots}
                members={snap?.members}
                isNew={isNew}
                canAnswer={item.id === answerableAskMessageId}
                viewerUserId={viewerUserId}
                onAnswer={answerMessage}
                actionProps={routineActionProps(row)}
              />
              {item.kind === "routine" && row.routine?.kind === "message"
                ? renderReactions(row, inGroup ? FRAMED_INDENT : 0, false)
                : null}
            </>
          )}
        </View>
      </View>
    );
  }

  function renderReactions(row: ThreadRow, marginStart: number, mine: boolean) {
    if (row.reactions.length === 0) return null;
    return (
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 4,
          marginTop: 6,
          marginStart,
          justifyContent: mine ? "flex-end" : "flex-start",
        }}
      >
        {row.reactions.map(([emoji, count]) => (
          <ReactionPill
            key={emoji}
            emoji={emoji}
            count={count}
            pop={poppedReactionKeys.has(reactionPopKey(row.item.id, emoji))}
          />
        ))}
      </View>
    );
  }

  /** A routine's shown result acts as the bot message it reads as: the run's start entry is its target. */
  function routineActionProps(row: ThreadRow): MessageActionProps | undefined {
    const message = routineMessage(row);
    return message && messageActionProps(message, row.messageId ?? message.id);
  }

  function routineMessage(row: ThreadRow): MobileMessage | undefined {
    const { item, routine } = row;
    if (item.kind !== "routine" || routine?.kind !== "message") return undefined;
    let message = routineMessages.get(item);
    if (!message) {
      message = routineResultMessage(item, routine.text);
      routineMessages.set(item, message);
    }
    return message;
  }

  function renderMessage(
    row: ThreadRow,
    message: MobileMessage,
    isNew: boolean,
    enableJump: boolean | undefined,
  ) {
    const actionProps = messageActionProps(message, row.messageId);
    const stack = row.imageStack;
    // An image stack acts on its newest message, the rest of the row on the message that opens it.
    const frontActionProps = stack
      ? messageActionProps(stack.front.item, stack.front.messageId)
      : actionProps;
    const drawnBlocks = visibleMessageBlocks(message.blocks, showSteps);
    const chrome: MessageChrome = isAsideOnlyMessage(drawnBlocks) ? "aside" : "row";
    const authorBotId = message.role === "bot" ? message.botId : botId;
    const author = messageBot(authorBotId);
    const person = messagePerson(message);
    // Your own words sit on the trailing edge; a bot's and another person's on the leading one.
    const mine = message.role === "user" && !person;
    const authorStatus = isLiveMessage(message)
      ? (snap?.activeRuns?.find((run) => run.botId === authorBotId)?.status ??
        (snap?.run?.botId === authorBotId ? snap?.run?.status : currentBotStatus))
      : undefined;
    const isNarrationBotBubble =
      chrome === "row" &&
      message.role === "bot" &&
      drawnBlocks.length > 0 &&
      !drawnBlocks.some((block) => CARD_ONLY_BLOCK_KINDS.has(block.kind));
    const replyTo = message.role === "user" ? message.replyTo : undefined;
    const replyPreviewNode =
      chrome === "row" && replyTo ? repliedMessage(replyTo.entryId) : undefined;
    const previewCard = chrome === "row" ? linkPreviewCardOf(message) : undefined;
    const cardReplacesBubbleView = previewCard
      ? cardReplacesBubble(drawnBlocks, previewCard)
      : false;
    const replyToRow = () => {
      if (row.messageId) startReply(message, row.messageId);
    };
    const bubble = (
      <MessageBubble
        botId={botId ?? snap?.members?.[0]?.botId ?? ""}
        groupId={groupId}
        message={message}
        replyPreview={replyPreviewNode}
        canAnswer={message.id === answerableAskMessageId}
        takeoverLive={message.id === takeoverItemId}
        takeoverWaitingOn={takeoverWaitingOn.get(message.id)}
        viewerUserId={viewerUserId}
        onAnswer={answerMessage}
        onOpenBot={openBot}
        onOpenComputer={openComputerFromCard}
        onPreviewMarkdown={setMarkdownPreview}
        actionProps={actionProps}
        isNew={isNew}
        imageStack={stack}
        imageActionProps={frontActionProps}
        imageArrival={Boolean(
          stack &&
            !enableJump &&
            stack.front.item.id !== message.id &&
            newMessageIds.has(stack.front.item.id),
        )}
        authorName={
          person?.name ??
          (message.role === "user" ? (message.agent?.name ?? t("You")) : author.name)
        }
        incoming={Boolean(person)}
        // The card shows the link, so the bubble does not repeat the line that is only that link.
        previewedUrl={previewCard && !cardReplacesBubbleView ? previewCard.url : undefined}
        onOpenSession={openStepSession}
        routineLinks={!shared}
        backgroundTasks={tasksByMessage.get(message.id)}
      />
    );
    const bubblePart = (imagePart: "words" | "images") => cloneElement(bubble, { imagePart });
    const previewNode = previewCard ? (
      <MessageArrival
        isNew={isNew}
        enterDelayMs={message.role === "bot" ? (arrivalStaggerMs.get(message.id) ?? 0) : 0}
      >
        <LinkPreviewCard
          card={previewCard}
          target={groupId ? { groupId } : { botId: botId ?? snap?.members?.[0]?.botId ?? "" }}
          mono={message.role === "user" || !inGroup}
          align={mine ? "end" : "start"}
          onLongPress={actionProps.onLongPress}
          accessibilityActions={actionProps.accessibilityActions}
          onAccessibilityAction={actionProps.onAccessibilityAction}
        />
      </MessageArrival>
    ) : null;
    const withPreview = (content: ReactNode) =>
      previewNode ? (
        cardReplacesBubbleView ? (
          // The card takes the bubble's place: the quote it carried stays above it, its skill lines under it.
          <View style={{ alignItems: mine ? "flex-end" : "flex-start" }}>
            <ReplyQuote message={message} replyPreview={replyPreviewNode} />
            {previewNode}
            <CardSkillLines
              message={message}
              isNew={isNew}
              backgroundTasks={tasksByMessage.get(message.id)}
              taskBotId={shared ? null : (botId ?? null)}
            />
          </View>
        ) : (
          <View style={{ gap: 4 }}>
            {content}
            {previewNode}
          </View>
        )
      ) : (
        content
      );
    // The person's bubbles: theirs on the trailing edge, another person's under their name.
    const personBubbles =
      chrome === "row" && message.role === "user"
        ? withPreview(
            stack ? (
              // The bubble's hold would race the stack's own long press, so the words and the
              // stack are two bubbles: the words keep the hold on the host's actions, the stack
              // keeps the entrance and its own long press on the newest message's.
              <View style={{ gap: 8, alignItems: mine ? "flex-end" : "flex-start" }}>
                {message.blocks.some((block) => block.kind !== "image") || replyTo ? (
                  <AnimatedMessageBubble
                    variant="user"
                    isNew={isNew}
                    onLongPress={actionProps.onLongPress}
                    accessibilityActions={actionProps.accessibilityActions}
                    onAccessibilityAction={actionProps.onAccessibilityAction}
                  >
                    {bubblePart("words")}
                  </AnimatedMessageBubble>
                ) : null}
                <AnimatedMessageBubble
                  variant="user"
                  isNew={isNew}
                  entranceOnly
                  onLongPress={frontActionProps.onLongPress}
                >
                  {bubblePart("images")}
                </AnimatedMessageBubble>
              </View>
            ) : (
              <AnimatedMessageBubble
                variant="user"
                isNew={isNew}
                onLongPress={actionProps.onLongPress}
                accessibilityActions={actionProps.accessibilityActions}
                onAccessibilityAction={actionProps.onAccessibilityAction}
              >
                {bubble}
              </AnimatedMessageBubble>
            ),
          )
        : null;
    return (
      <>
        {chrome === "row" && message.role === "bot" ? (
          <MessageRow
            avatar={
              <BotAvatar
                character={author.avatarCharacter}
                size={sizes.message}
                status={authorStatus}
              />
            }
            author={author.name}
            showAuthor={inGroup && row.firstOfGroup}
            showAvatar={inGroup && row.lastOfGroup}
            mono={!inGroup}
          >
            {withPreview(
              isNarrationBotBubble ? (
                <AnimatedMessageBubble
                  variant="bot"
                  isNew={isNew}
                  enterDelayMs={arrivalStaggerMs.get(message.id) ?? 0}
                  // A table scrolls sideways inside the bubble; a rightward drag
                  // there must move the table, not start a reply.
                  enableSwipeReply={
                    !enableJump &&
                    Boolean(row.messageId) &&
                    !message.blocks.some(
                      (block) => block.kind === "text" && hasMarkdownTable(block.text),
                    )
                  }
                  onLongPress={actionProps.onLongPress}
                  onSwipeReply={replyToRow}
                  accessibilityActions={actionProps.accessibilityActions}
                  onAccessibilityAction={actionProps.onAccessibilityAction}
                >
                  {bubble}
                </AnimatedMessageBubble>
              ) : (
                <MessageArrival isNew={isNew} enterDelayMs={arrivalStaggerMs.get(message.id) ?? 0}>
                  {drawnBlocks.some((block) => block.kind === "widget") ? (
                    bubble
                  ) : (
                    <Pressable accessible={false} onLongPress={actionProps.onLongPress}>
                      {bubble}
                    </Pressable>
                  )}
                </MessageArrival>
              ),
            )}
          </MessageRow>
        ) : chrome === "row" && person ? (
          <MessageRow
            avatar={
              <UserAvatar
                initials={userInitials(person.name)}
                image={person.image}
                size={sizes.message}
              />
            }
            author={person.name}
            showAuthor={row.firstOfGroup}
            showAvatar={row.lastOfGroup}
          >
            {personBubbles}
          </MessageRow>
        ) : chrome === "row" ? (
          personBubbles
        ) : (
          <View>{bubble}</View>
        )}
        {message.role === "user" && message.agent && row.lastOfGroup ? (
          <AgentLabel name={message.agent.name} />
        ) : null}
        {renderReactions(row, chrome === "row" && !mine && inGroup ? FRAMED_INDENT : 0, mine)}
      </>
    );
  }

  const workingBotsForLine = inGroup
    ? workingGroupBots
    : currentBot && botWorking && !hasLiveProgress
      ? [
          {
            botId: currentBot.id,
            name: currentBot.name,
            avatarCharacter: currentBot.avatarCharacter,
            status: currentBotStatus,
          },
        ]
      : [];
  // One bot only: an activity line names one bot's tool, so it would mislabel a group.
  const workingName =
    workingBotsForLine.length === 1
      ? (workingBotsForLine[0]?.name ?? t("Agent"))
      : t("{count} agents working", { count: workingBotsForLine.length });
  const workingAvatar =
    workingBotsForLine.length === 1 ? (
      <BotAvatar
        character={workingBotsForLine[0]?.avatarCharacter}
        size={sizes.message}
        status="running"
      />
    ) : (
      <GroupAvatar members={workingBotsForLine} size={sizes.message} />
    );
  // The typing bubble (design contract decision D1-b): no elapsed clock, no
  // generic "is working…" copy — three pulsing dots, or, for a single bot
  // whose activity is known, that activity in chatoyant text instead.
  //
  // 7c: it exits with a 120ms fade rather than snapping away the instant work
  // stops. `footerVisible` keeps the row mounted for that fade; `lastWorking`
  // remembers the avatar/name/activity to keep drawing while `workingActive`
  // has already gone false but the fade hasn't finished.
  const workingActive = workingBotsForLine.length > 0;
  const [footerVisible, setFooterVisible] = useState(workingActive);
  const footerOpacity = useSharedValue(workingActive ? 1 : 0);
  const shownActivityLabel = workingBotsForLine.length === 1 ? activityLabel : undefined;
  const lastWorking = useRef({
    avatar: workingAvatar,
    name: workingName,
    activityLabel: shownActivityLabel,
  });
  if (workingActive) {
    lastWorking.current = {
      avatar: workingAvatar,
      name: workingName,
      activityLabel: shownActivityLabel,
    };
  }
  useEffect(() => {
    if (workingActive) {
      setFooterVisible(true);
      footerOpacity.value = 1;
      return;
    }
    if (!footerVisible) return;
    footerOpacity.value = withTiming(0, { duration: CHAT_MOTION.typingExitMs }, (finished) => {
      if (finished) runOnJS(setFooterVisible)(false);
    });
    // footerVisible is read, not a trigger: re-running this branch every time
    // it flips would cancel the very fade it just started.
  }, [workingActive]);
  const footerAnimatedStyle = useAnimatedStyle(() => ({ opacity: footerOpacity.value }));
  function showLatest() {
    // The primary tab has no Back button to leave a message's bounded history page.
    if (showPinnedPage) router.setParams({ messageId: undefined, jumpId: undefined });
    performScroll(scrollBehavior.current.jumpToLatest());
    setThreadScrollState(scrollBehavior.current.state());
  }
  const ownBot = voiceBot && currentBot?.isOwner && !currentBot.isShared ? currentBot : undefined;
  const pressVoice = useVoicePress({
    bot: threadSettled ? ownBot : undefined,
    voiceOn: voiceId !== undefined,
    blocked: stoppable || sending,
    start: () => {
      if (!ownBot) return;
      showLatest();
      startPhoneVoice(ownBot, secret);
    },
  });

  const workingFooter = footerVisible ? (
    <Animated.View
      style={[{ marginTop: GROUP_GAP }, footerAnimatedStyle]}
      // The typing bubble grows the thread without a new message; keep it in
      // view above the composer when the reader is at the latest messages.
      onLayout={() => performScroll(scrollBehavior.current.onTailChanged())}
    >
      <MessageRow
        avatar={workingActive ? workingAvatar : lastWorking.current.avatar}
        author={workingActive ? workingName : lastWorking.current.name}
        showAuthor={inGroup}
        showAvatar={inGroup}
        mono={!inGroup}
      >
        <TypingBubble
          activityLabel={workingActive ? shownActivityLabel : lastWorking.current.activityLabel}
        />
      </MessageRow>
    </Animated.View>
  ) : null;

  const threadEnd = (
    <>
      {workingFooter}
      {voiceCompany || voiceLine ? (
        <View
          style={{ marginTop: GROUP_GAP }}
          onLayout={() => performScroll(scrollBehavior.current.onTailChanged())}
        >
          {voiceCompany ? (
            <VoiceNotice name={displayName ?? t("Bot")} company={voiceCompany} />
          ) : null}
          {voiceLine ? <VoiceLine line={voiceLine} /> : null}
        </View>
      ) : null}
    </>
  );

  const loadEarlierControl =
    snap?.olderCursor != null ? (
      <Pressable
        disabled={loadingOlder}
        onPress={() => void loadOlderMessages()}
        style={{
          alignSelf: "center",
          paddingHorizontal: 12,
          paddingVertical: 10,
        }}
      >
        <Text style={{ color: tokens.mutedForeground, fontSize: 13 }}>
          {loadingOlder ? t("Loading…") : t("Load earlier messages")}
        </Text>
      </Pressable>
    ) : null;

  // Built here, not in `ComposerInset`'s children, so a composer resize reuses them: the pinned
  // page's rows as they are, and the list's renderer, which `strictMode` keeps for its cells.
  const pinnedRows = showPinnedPage
    ? rows.map((row, index) => renderRow(row, { enableJump: true, previous: rows[index - 1] }))
    : null;
  const renderItem = ({ item, index }: { item: ThreadRow; index: number }) =>
    renderRow(item, { previous: liveRows[index + 1] });

  const replyDrawing = replyTarget?.message.blocks.find(
    (block): block is Extract<MessageBlock, { kind: "widget" }> =>
      block.kind === "widget" &&
      !!block.homeWidgetId &&
      (!replyTarget.artifactId || block.artifactId === replyTarget.artifactId),
  );

  function renderThreadBody(
    composerHeight: number,
    onComposerLayout: (event: LayoutChangeEvent) => void,
  ) {
    function renderComposer(composerState: ReturnType<typeof useThreadComposer>) {
      const {
        draft,
        selectedMentions,
        selectedSkill,
        mentionOptions,
        slashSkillOptions,
        slashActionOptions,
        focused,
        setFocused,
        textInputRef,
        onInputLayout,
        linkPreview,
        dictation,
        releaseSmartReply,
        updateDraft,
        trackSelection,
        insertMention,
        insertSkill,
        insertDictation,
        clear,
      } = composerState;
      const canSend = Boolean(draft.trim()) || activePendingAttachments.length > 0;
      return (
        <>
          {mentionOptions.length ? (
            <View
              testID="mention-picker"
              style={{
                marginTop: 12,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: tokens.border,
                backgroundColor: tokens.card,
                overflow: "hidden",
              }}
            >
              {mentionOptions.map((mention) => (
                <Pressable
                  key={mentionChipKey(mention)}
                  accessibilityLabel={t("@{name}", { name: mention.name })}
                  onPress={() => insertMention(mention)}
                  style={{
                    flexDirection: "row",
                    alignItems: "flex-start",
                    gap: 10,
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                  }}
                >
                  <MentionOptionIcon mention={mention} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: tokens.foreground, fontSize: 14 }}>@{mention.name}</Text>
                    {mention.subtitle ? (
                      <Text
                        numberOfLines={1}
                        style={{
                          color: tokens.mutedForeground,
                          fontSize: 12.5,
                          marginTop: 2,
                        }}
                      >
                        {mention.subtitle}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              ))}
            </View>
          ) : null}
          {slashSkillOptions.length || slashActionOptions.length ? (
            <View
              testID="slash-picker"
              style={{
                marginTop: 12,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: tokens.border,
                backgroundColor: tokens.card,
                overflow: "hidden",
              }}
            >
              {slashSkillOptions.map((skill) => (
                <Pressable
                  key={skill.id}
                  accessibilityLabel={t("Skill {name}", { name: skill.name })}
                  onPress={() => insertSkill(skill)}
                  style={{
                    flexDirection: "row",
                    alignItems: "flex-start",
                    gap: 10,
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                  }}
                >
                  <NativeSymbol
                    ios="cube"
                    android="cube-outline"
                    size={16}
                    color={tokens.mutedForeground}
                  />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: tokens.foreground, fontSize: 14 }}>{skill.name}</Text>
                    <Text
                      numberOfLines={1}
                      style={{
                        color: tokens.mutedForeground,
                        fontSize: 12.5,
                        marginTop: 2,
                      }}
                    >
                      {truncateSlashDescription(skill.description)}
                    </Text>
                  </View>
                </Pressable>
              ))}
              {slashActionOptions.map((action) => (
                <Pressable
                  key={action.id}
                  accessibilityLabel={t(action.label)}
                  onPress={() => {
                    clear();
                    runSlashAction(action.id);
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                  }}
                >
                  <NativeSymbol
                    ios="gearshape"
                    android="settings-outline"
                    size={16}
                    color={tokens.mutedForeground}
                  />
                  <Text style={{ color: tokens.foreground, fontSize: 14 }}>{t(action.label)}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <View
            style={{
              marginTop: COMPOSER_GAP,
              // On the tab bar's 14 pt edges: the composer and the bar under it read as one column.
              flexDirection: "row",
              alignItems: "flex-end",
              gap: 8,
            }}
          >
            <ComposerShell
              style={{ flex: 1 }}
              leading={
                dictation.dictating ? undefined : (
                  <ComposerAttachButton
                    open={attachSheetOpen}
                    actions={attachActions}
                    onAndroidOpen={showAttachMenu}
                  />
                )
              }
              state={canSend ? "typing" : "idle"}
              focused={focused}
              dictating={dictation.dictating}
              dictationVolume={dictation.volume}
              attachments={
                activePendingAttachments.length || linkPreview.view.status !== "idle" ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    // The link preview takes the row's width, which a horizontal scroll view
                    // never imposes on its children: measure it once and pass it down.
                    onLayout={(event) => setAttachmentsRowWidth(event.nativeEvent.layout.width)}
                  >
                    <View style={{ flexDirection: "row", gap: 8 }}>
                      {activePendingAttachments.map((attachment) => (
                        <ComposerAttachment
                          key={attachment.id}
                          name={attachment.name}
                          previewUri={attachment.previewUri}
                          disabled={dictation.dictating}
                          onRemove={() =>
                            setPendingAttachments((current) =>
                              current.filter((item) => item.id !== attachment.id),
                            )
                          }
                        />
                      ))}
                      {linkPreview.view.status === "idle" ? null : (
                        <ComposerLinkPreview
                          width={attachmentsRowWidth}
                          view={linkPreview.view}
                          disabled={dictation.dictating}
                          onRemove={() => linkPreview.controller.remove()}
                        />
                      )}
                    </View>
                  </ScrollView>
                ) : undefined
              }
              trailing={
                dictation.dictating ? undefined : (
                  <>
                    {dictation.available && voiceId === undefined ? (
                      <ComposerButton
                        label={t("Dictate")}
                        haptic="none"
                        variant="bare"
                        disabled={sending}
                        onPress={dictation.start}
                      >
                        <NativeSymbol
                          ios="mic"
                          android="mic-outline"
                          size={20}
                          color={tokens.foreground}
                        />
                      </ComposerButton>
                    ) : null}
                    {pressVoice && !canSend ? <VoiceDisc onPress={pressVoice} /> : null}
                    {canSend ? (
                      <ComposerButton
                        label={t("Send")}
                        haptic="send"
                        arrive
                        disabled={sending}
                        onPress={() => void send(composerState)}
                      >
                        <NativeSymbol
                          ios="arrow.up"
                          android="arrow-up"
                          size={16}
                          color={tokens.primaryForeground}
                        />
                      </ComposerButton>
                    ) : null}
                    {stoppable && !canSend ? (
                      <ComposerButton
                        label={t("Stop")}
                        haptic="commit"
                        disabled={sending}
                        contour={
                          <StopContour size={sizes.composerAction + 4} color={stopContourColor} />
                        }
                        onPress={() => void stop()}
                      >
                        <NativeSymbol
                          ios="stop.fill"
                          android="stop"
                          size={13}
                          color={tokens.primaryForeground}
                        />
                      </ComposerButton>
                    ) : null}
                  </>
                )
              }
              dictationCancel={
                dictation.dictating ? (
                  <ComposerButton
                    label={t("Cancel dictation")}
                    haptic="none"
                    variant="bare"
                    onPress={dictation.cancel}
                  >
                    <NativeSymbol ios="xmark" android="close" size={16} color={tokens.foreground} />
                  </ComposerButton>
                ) : undefined
              }
              dictationConfirm={
                dictation.dictating ? (
                  <>
                    {stoppable ? (
                      <ComposerButton
                        label={t("Stop")}
                        haptic="commit"
                        disabled={sending}
                        contour={
                          <StopContour size={sizes.composerAction + 4} color={stopContourColor} />
                        }
                        onPress={() => void stop()}
                      >
                        <NativeSymbol
                          ios="stop.fill"
                          android="stop"
                          size={13}
                          color={tokens.primaryForeground}
                        />
                      </ComposerButton>
                    ) : null}
                    <ComposerButton
                      label={t("Insert dictation")}
                      haptic="none"
                      onPress={insertDictation}
                    >
                      <NativeSymbol
                        ios="checkmark"
                        android="checkmark"
                        size={16}
                        color={tokens.primaryForeground}
                      />
                    </ComposerButton>
                  </>
                ) : undefined
              }
            >
              {dictation.dictating ? (
                <DictationPreview
                  prefix={dictation.previewPrefix}
                  finalText={dictation.finalText}
                  interimText={dictation.interimText}
                />
              ) : (
                <TextInput
                  ref={textInputRef}
                  onLayout={onInputLayout}
                  onChangeText={updateDraft}
                  onSelectionChange={(event) => trackSelection(event.nativeEvent.selection)}
                  accessibilityLabel={composerName(t, displayName, answerName)}
                  placeholder={
                    displayName || answerName
                      ? composerName(t, displayName, answerName)
                      : t("Message…")
                  }
                  placeholderTextColor={tokens.mutedForeground}
                  selectionColor={tokens.foreground}
                  cursorColor={tokens.foreground}
                  keyboardAppearance={colorScheme}
                  multiline
                  textAlignVertical="center"
                  blurOnSubmit={false}
                  onFocus={() => setFocused(true)}
                  onBlur={() => {
                    setFocused(false);
                    releaseSmartReply();
                  }}
                  style={{
                    color: tokens.foreground,
                    // 5 lines max, then the field scrolls internally. iOS's
                    // multiline box is border-box (Yoga), so its 11 pt of
                    // vertical padding below counts against this height too —
                    // without adding it back, only about 4 lines actually fit.
                    maxHeight: Platform.OS === "ios" ? 5 * 22 + 2 * 11 : 110,
                    writingDirection: "auto",
                    ...nativeTextStyle("composer"),
                    // A multiline iOS field puts all of a line height's extra
                    // leading above the glyphs, so the text sat low in the
                    // capsule; the font's own line box centres it. The row is
                    // `sizes.composerTarget` (44) tall, and one composer line is
                    // 22, so 11 on each side centres it there.
                    ...(Platform.OS === "ios"
                      ? { lineHeight: undefined, paddingVertical: 11 }
                      : { paddingVertical: 4 }),
                  }}
                >
                  {/* A field cannot hold a view: a picked token is its own styled text. */}
                  {composerSegments(draft, selectedMentions, selectedSkill).map((segment) =>
                    segment.kind === "text" ? (
                      <Text key={segment.start}>{segment.text}</Text>
                    ) : (
                      <Text key={segment.start} style={{ fontWeight: "600" }}>
                        <Text
                          style={{
                            color: tokens.mutedForeground,
                            fontWeight: "500",
                          }}
                        >
                          {segment.text.slice(0, 1)}
                        </Text>
                        {segment.text.slice(1)}
                      </Text>
                    ),
                  )}
                </TextInput>
              )}
            </ComposerShell>
          </View>
        </>
      );
    }

    return (
      <>
        <View style={{ flex: 1, position: "relative" }}>
          {showPinnedPage ? (
            <ScrollView
              key={pinnedTarget?.generation}
              ref={pinnedScroll}
              style={[{ flex: 1 }, BLEED_STYLE]}
              contentContainerStyle={{
                paddingHorizontal: THREAD_GUTTER,
                paddingTop: topRoom,
                paddingBottom: composerHeight,
              }}
              scrollIndicatorInsets={{ top: underBar, bottom: composerHeight }}
              automaticallyAdjustsScrollIndicatorInsets={false}
              onLayout={(event) => {
                pinnedJump.current.viewport = event.nativeEvent.layout.height;
                scrollToPinnedTarget();
              }}
              onContentSizeChange={(_, height) => {
                pinnedJump.current.content = height;
                scrollToPinnedTarget();
              }}
              onScrollBeginDrag={() => {
                pinnedJump.current.rowId = null;
              }}
              maintainVisibleContentPosition={KEEP_VISIBLE_POSITION}
              keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
              keyboardShouldPersistTaps="handled"
            >
              {loadEarlierControl}
              {pinnedRows}
              {threadEnd}
            </ScrollView>
          ) : (
            <InvertedThreadViewport key={threadKey}>
              <FlatList
                ref={scroll}
                data={shownRows}
                // FlatList's own prop, missing from its TypeScript types: it keeps the cells' renderer
                // while `renderItem` is unchanged, so a composer resize does not re-render each row.
                {...{ strictMode: true }}
                inverted
                keyExtractor={(row) => row.item.id}
                extraData={listExtraData}
                style={[{ flex: 1 }, BLEED_STYLE]}
                // Inverted: the top padding is the thread's bottom edge, the bottom one its top, under the
                // bar; the scroll indicator stops below the bar too.
                scrollIndicatorInsets={{ top: composerHeight, bottom: underBar }}
                // iOS would add the safe area on top of these, and on the inverted list its top lands
                // at the visual bottom: the indicator stopped well above the composer.
                automaticallyAdjustsScrollIndicatorInsets={false}
                contentContainerStyle={{
                  paddingHorizontal: THREAD_GUTTER,
                  paddingTop: composerHeight,
                  paddingBottom: topRoom,
                }}
                maintainVisibleContentPosition={KEEP_VISIBLE_POSITION}
                scrollEventThrottle={16}
                // dragging the thread down dismisses the keyboard following the
                // finger on iOS (Android has no true interactive equivalent, so it
                // dismisses on the drag instead); a tap that lands on a row's own
                // control still fires that control instead of just closing the keyboard.
                keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
                keyboardShouldPersistTaps="handled"
                onScrollBeginDrag={() => {
                  userDragging.current = true;
                }}
                onScroll={(event) => {
                  listOffset.current = event.nativeEvent.contentOffset.y;
                  if (userDragging.current) updateUserScroll(event);
                }}
                onScrollEndDrag={(event) => {
                  updateUserScroll(event);
                  userDragging.current = false;
                }}
                onMomentumScrollEnd={updateUserScroll}
                onLayout={() =>
                  performScroll(scrollBehavior.current.onLayout(userDragging.current))
                }
                onContentSizeChange={() => {
                  if (loadingOlderContent.current) {
                    loadingOlderContent.current = false;
                    return;
                  }
                  contentChanged.current();
                }}
                ListFooterComponent={pageOpened ? loadEarlierControl : null}
                ListHeaderComponent={threadEnd}
                renderItem={renderItem}
              />
            </InvertedThreadViewport>
          )}
          {(showPinnedPage ? jumpId : threadScrollState.detached) ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                threadScrollState.unread ? t("Jump to latest, new messages") : t("Jump to latest")
              }
              onPress={showLatest}
              style={{
                position: "absolute",
                left: "50%",
                marginLeft: -21,
                bottom: composerHeight + 12,
                width: 42,
                height: 42,
                borderRadius: 21,
                borderWidth: 1,
                borderColor: native.fillPressed,
                backgroundColor: native.fill,
                boxShadow: shadowsForAppearance(colorScheme).floating,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <NativeSymbol
                ios="arrow.down"
                android="arrow-down"
                size={18}
                color={tokens.foreground}
              />
              {threadScrollState.unread ? (
                <View
                  style={{
                    position: "absolute",
                    top: 3,
                    right: 3,
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: tokens.primary,
                  }}
                />
              ) : null}
            </Pressable>
          ) : null}
        </View>
        <View
          onLayout={onComposerLayout}
          style={{
            // Floats over the thread's end, so the bubbles pass under the composer's glass.
            position: "absolute",
            left: THREAD_GUTTER,
            right: THREAD_GUTTER,
            bottom: 0,
            // 8 px above the safe area (floored so devices without a safe-area
            // inset, e.g. Android's 3-button nav, still keep a little breathing
            // room). Where the keyboard resizes the thread instead of sliding it,
            // the inset drops to 8 px above an open keyboard.
            paddingBottom: composerBottomInset,
          }}
        >
          {/* The thread fades out behind the composer and is solid below it: nothing reads between the composer and the tab bar. */}
          <BottomScrollEdge
            height={composerBottomInset + 24}
            fade={24}
            style={{ left: -THREAD_GUTTER, right: -THREAD_GUTTER }}
          />
          {error ? (
            <View
              accessibilityRole="alert"
              style={{
                marginTop: 12,
                minHeight: 44,
                borderRadius: 22,
                backgroundColor: hexWithAlpha(tokens.destructive, 0.08),
                paddingHorizontal: 16,
                paddingVertical: 10,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
              }}
            >
              <Text style={{ color: tokens.destructive, fontSize: 13, flex: 1 }}>{error}</Text>
              <Pressable accessibilityLabel={t("Dismiss error")} onPress={() => setError(null)}>
                <Text style={{ color: tokens.destructive }}>✕</Text>
              </Pressable>
            </View>
          ) : null}
          {replyTarget ? (
            // 7g: rises in on every appearance — the action sheet's "Reply" and
            // a bubble swipe past the threshold both just set `replyTarget`.
            <Animated.View
              entering={
                reducedMotion
                  ? FadeIn.duration(CHAT_MOTION.reducedFadeMs)
                  : FadeInDown.duration(CHAT_MOTION.replyPreviewMs)
              }
              style={{
                marginTop: 12,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: tokens.border,
                backgroundColor: tokens.card,
                paddingHorizontal: 12,
                paddingVertical: 10,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
              }}
            >
              {replyDrawing && artifactTarget ? (
                <DrawingPreview
                  thumbnail
                  target={artifactTarget}
                  artifactId={replyDrawing.artifactId}
                />
              ) : null}
              <View style={{ flex: 1 }}>
                <Text style={{ color: tokens.mutedForeground, fontSize: 12 }}>
                  {t("Replying to")}
                </Text>
                <Text style={{ color: tokens.foreground, fontSize: 13 }} numberOfLines={1}>
                  {replyDrawing?.title ?? previewMessageText(replyTarget.message)}
                </Text>
              </View>
              <Pressable
                accessibilityLabel={t("Cancel reply")}
                onPress={() => setReplyTarget(null)}
              >
                <Text style={{ color: tokens.mutedForeground }}>✕</Text>
              </Pressable>
            </Animated.View>
          ) : null}
          {rewindTarget ? (
            <View
              style={{
                marginTop: 12,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: tokens.border,
                backgroundColor: tokens.sidebar,
                paddingHorizontal: 12,
                paddingVertical: 10,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
              }}
            >
              <Text
                style={{ color: tokens.mutedForeground, fontSize: 12, flex: 1 }}
                numberOfLines={2}
              >
                {`Editing message · ${rewindRemovedCount} messages after it will be removed`}
              </Text>
              <Pressable accessibilityLabel="Cancel edit" onPress={cancelRewind}>
                <Text style={{ color: tokens.mutedForeground }}>✕</Text>
              </Pressable>
            </View>
          ) : null}
          {attachmentNotice ? (
            <Text style={{ color: tokens.warning, marginTop: 12, fontSize: 13 }}>
              {attachmentNotice}
            </Text>
          ) : null}
          <ThreadComposer
            ref={composer}
            threadKey={threadKey}
            threadId={notificationThreadId}
            mentionTargets={composerMentionTargets}
            agentSkills={agentSkills}
            shared={shared}
            onImagePaste={(images) => void addAttachments((count) => pickImages(count, images))}
            smartReply={{ rows, snapshot: snap, viewer, creatorId, botId, displayName }}
          >
            {renderComposer}
          </ThreadComposer>
        </View>
      </>
    );
  }
  return (
    <ThreadProviders
      tableActions={tableActions}
      mentions={composerMentionTargets}
      skills={agentSkills}
    >
      <AmbientBackground />
      <AnimatedKeyboardAvoidingView
        behavior="height"
        enabled={!keyboardSlides}
        keyboardVerticalOffset={headerHeight - underBar}
        style={[{ flex: 1, paddingHorizontal: THREAD_GUTTER }, keyboardSlide]}
      >
        <ComposerInset onResize={resizeComposer}>{renderThreadBody}</ComposerInset>
        <Modal
          visible={botActionsOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setBotActionsOpen(false)}
        >
          <View
            style={{
              flex: 1,
              justifyContent: "center",
              padding: 24,
              backgroundColor: tokens.overlay,
            }}
          >
            <Pressable
              accessibilityLabel={t("Cancel")}
              onPress={() => setBotActionsOpen(false)}
              style={{
                position: "absolute",
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
              }}
            />
            <View
              accessibilityViewIsModal
              style={{
                backgroundColor: tokens.popover,
                borderRadius: 24,
                paddingVertical: 12,
              }}
            >
              {botActions.map((action) => (
                <Pressable
                  key={action.label}
                  accessibilityRole="button"
                  onPress={() => {
                    setBotActionsOpen(false);
                    action.onPress();
                  }}
                  style={{
                    minHeight: 56,
                    justifyContent: "center",
                    paddingHorizontal: 24,
                  }}
                >
                  <Text
                    style={{
                      color: action.destructive ? tokens.destructive : tokens.popoverForeground,
                      fontSize: 16,
                    }}
                  >
                    {action.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        </Modal>
        {markdownPreview && artifactTarget ? (
          <MarkdownArtifactPreview
            threadTarget={artifactTarget}
            target={markdownPreview}
            onClose={() => setMarkdownPreview(null)}
          />
        ) : null}
        {tablePreview ? (
          <TablePreview table={tablePreview} onClose={() => setTablePreview(null)} />
        ) : null}
        {stepSession ? (
          <SessionSheet
            session={stepSession}
            botId={botId ?? snap?.members?.[0]?.botId ?? ""}
            groupId={groupId}
            bots={mentionBots}
            members={snap?.members}
            onClose={() => setStepSession(null)}
          />
        ) : null}
      </AnimatedKeyboardAvoidingView>
      {underVoice ? (
        <ThreadScrollEdge height={pillEnd + 32} solid={pillEnd} />
      ) : barTransparent ? (
        <ThreadScrollEdge height={headerHeight + 40} />
      ) : null}
    </ThreadProviders>
  );
}

// The native edge can dim the entire inverted list. The thread already draws both fades.
function InvertedThreadViewport({ children }: { children: ReactElement }) {
  if (Platform.OS !== "ios" || Number.parseInt(Platform.Version, 10) < 26) return children;
  return (
    <ScrollViewMarker style={{ flex: 1 }} scrollEdgeEffects={{ top: "hidden", bottom: "hidden" }}>
      {children}
    </ScrollViewMarker>
  );
}

function MentionOptionIcon({ mention }: { mention: ComposerMention }) {
  const tokens = useMobileTokens();
  if (mention.kind === "routine") {
    return (
      <NativeSymbol ios="clock" android="time-outline" size={16} color={tokens.mutedForeground} />
    );
  }
  if (mention.kind === "connector") {
    return (
      <NativeSymbol
        ios="puzzlepiece.extension"
        android="extension-puzzle-outline"
        size={16}
        color={tokens.mutedForeground}
      />
    );
  }
  if (mention.kind === "group") {
    return (
      <View
        style={{
          width: 16,
          height: 16,
          borderRadius: 8,
          backgroundColor: tokens.muted,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ color: tokens.foreground, fontSize: 9 }}>G</Text>
      </View>
    );
  }
  if (mention.kind === "everyone") {
    return (
      <View
        style={{
          width: 16,
          height: 16,
          borderRadius: 8,
          backgroundColor: tokens.muted,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ color: tokens.foreground, fontSize: 9 }}>@</Text>
      </View>
    );
  }
  return (
    <View
      style={{
        width: 16,
        height: 16,
        borderRadius: 4,
        backgroundColor: mention.color ?? tokens.mutedForeground,
      }}
    />
  );
}

/** The send arrow pivots in like the web's `animate-arrive`, but rotating —
 * -90° to 0°, scaling up from .6, fading in — over `motion.pivot`. */
const COMPOSER_PIVOT = new Keyframe({
  0: { opacity: 0, transform: [{ rotate: "-90deg" }, { scale: 0.6 }] },
  100: {
    opacity: 1,
    transform: [{ rotate: "0deg" }, { scale: 1 }],
    easing: Easing.bezier(0.32, 0.72, 0, 1),
  },
}).duration(motion.pivot);

/** A composer action disc: a `sizes.composerTarget` (44 pt) touch target
 * around a `sizes.composerAction` (36 pt) `primary` disc, or a bare icon, with
 * `useComposerPress` feedback. */
function ComposerButton({
  label,
  onPress,
  disabled,
  arrive = false,
  haptic,
  contour,
  variant = "disc",
  children,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** Animate in with a pivot on mount — the send arrow appearing with the first character. */
  arrive?: boolean;
  /** "none" for a dictation control that already fires its own haptic (mic tap, ✓ insert) or has none (×). */
  haptic: "send" | "commit" | "none";
  /** The Stop button's animated ring, drawn just outside the disc. */
  contour?: ReactNode;
  /** "bare" draws just the icon at full size in the touch target, no ink
   * disc — dictation's × (the design has no disc behind Cancel,
   * unlike Send/Stop/✓). */
  variant?: "disc" | "bare";
  children: ReactNode;
}) {
  const tokens = useMobileTokens();
  const reducedMotion = useReducedMotion();
  const { iconStyle, fillStyle, press } = useComposerPress();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={() => {
        if (haptic === "send") sendHaptic();
        else if (haptic === "commit") commitHaptic();
        onPress();
      }}
      onPressIn={() => press(true)}
      onPressOut={() => press(false)}
      style={{
        width: sizes.composerTarget,
        height: sizes.composerTarget,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {contour}
      {variant === "bare" ? <ComposerPressFill style={fillStyle} /> : null}
      <Animated.View
        entering={arrive && !reducedMotion ? COMPOSER_PIVOT : undefined}
        style={[
          variant === "disc"
            ? {
                width: sizes.composerAction,
                height: sizes.composerAction,
                borderRadius: radii.pill,
                backgroundColor: tokens.primary,
                alignItems: "center",
                justifyContent: "center",
              }
            : { alignItems: "center", justifyContent: "center" },
          iconStyle,
        ]}
      >
        {children}
      </Animated.View>
    </Pressable>
  );
}

function previewMessageText(message: MobileMessage, quote?: string): string {
  const text = message.blocks
    .flatMap((block) => {
      if (block.kind === "channel_message" && block.text) {
        return [
          `${messagingProviderLabel(block.provider, block.transport)} · ${block.fromLabel}: ${block.text}`,
        ];
      }
      if (block.kind === "text" && block.text) return [block.text];
      return [];
    })
    .join(" ")
    .trim();
  const preview = quote ? `“${quote}”` : text;
  if (preview)
    return message.role === "user" && message.agent
      ? `${message.agent.name} · ${preview}`
      : preview;
  if (message.blocks.some((block) => block.kind === "image" || block.kind === "file")) {
    return t("Attachment");
  }
  return t("Message");
}

function memberName(
  members: MobileSnapshot["members"] | undefined,
  botId: string | undefined,
): string | undefined {
  if (!botId || !members) return undefined;
  return members.find((member) => member.botId === botId)?.name;
}

async function speakMessage(botId: string, message: MobileMessage) {
  const text = blockText(message);
  if (!text.trim()) return;
  if (!(await speakText(text, { botId }))) {
    throw explainedError(t("Add a voice provider in Voice settings."));
  }
}

const MessageBubble = memo(function MessageBubble({
  botId,
  groupId,
  message,
  replyPreview,
  canAnswer,
  takeoverLive,
  takeoverWaitingOn,
  viewerUserId,
  onAnswer,
  onOpenBot,
  onOpenComputer,
  onPreviewMarkdown,
  actionProps,
  isNew,
  imageStack,
  imageActionProps,
  imageArrival,
  imagePart,
  authorName,
  incoming = false,
  openImageViewer,
  previewedUrl,
  onOpenSession,
  routineLinks = true,
  backgroundTasks,
}: {
  botId: string;
  groupId?: string;
  message: MobileMessage;
  replyPreview?: MobileMessage;
  canAnswer: boolean;
  /** This message is the computer card of a run still waiting for the user's screen. */
  takeoverLive?: boolean;
  /** This message is the computer card of another person's run, which waits on them by name. */
  takeoverWaitingOn?: string;
  viewerUserId?: string;
  onAnswer: (message: MobileMessage, answer: string, edits?: CardEdits) => Promise<void>;
  onOpenBot: (botId: string, name: string) => void;
  onOpenComputer?: (botId: string) => void;
  onPreviewMarkdown: (target: MarkdownArtifactPreviewTarget) => void;
  actionProps: MessageActionProps;
  isNew: boolean;
  /** The images of the stack this message opens, when the thread joins consecutive image messages. */
  imageStack?: ImageStackModel;
  /** What a long press on its images does: the actions of the stack's newest message. */
  imageActionProps?: MessageActionProps;
  /** A newer image joined the stack in this render. */
  imageArrival?: boolean;
  /** Draws only the words and files, or only the images, when they sit in bubbles of their own. */
  imagePart?: "words" | "images";
  /** Who sent it, as assistive tech names the images. */
  authorName: string;
  /** Another person's message in a group, drawn on the leading edge under their name. */
  incoming?: boolean;
  /** Opens the image viewer from inside a native modal, where a link would dismiss the modal. */
  openImageViewer?: (payload: ImageViewerPayload) => void;
  /** The link its card shows: a line that is only this link is left out of the text drawn. */
  previewedUrl?: string;
  /** Opens the helper session a step ran. */
  onOpenSession?: (sessionId: SessionId, title: string) => void;
  /** False on a bot shared with you: its routine screens are its owner's. */
  routineLinks?: boolean;
  /** The running background tasks this message launched, each drawn as a line under it. */
  backgroundTasks?: readonly BackgroundTask[];
}) {
  const tokens = useMobileTokens();
  const { t } = useI18n();
  const showSteps = useDebugMode();
  const artifactTarget: MobileArtifactTarget = groupId ? { groupId } : { botId };
  const cardBotId = message.role === "bot" ? message.botId : botId;
  // The projection rebuilds the message on every event: keyed on its mentions' content, the
  // resolver stays the same object and the memoized markdown it feeds does not re-parse.
  const mentionsKey = linkMentionsKey(message);
  const mentions = useMemo<NativeLinkMentions | undefined>(() => {
    const lookup = linkMentionsOf(message);
    const target: MobileArtifactTarget = groupId ? { groupId } : { botId };
    return (
      lookup && {
        ...lookup,
        icon: (artifactId, tint) => (
          <LinkMentionIcon target={target} artifactId={artifactId} tint={tint} />
        ),
      }
    );
  }, [mentionsKey, groupId, botId]);
  // Mono-bot grammar (design contract §3b): the narration bubble caps at 82%
  // of the thread instead of 88% of the content column.
  const mono = !groupId;
  const skillLines = useSkillLines(message, isNew);
  const taskLines = useBackgroundTaskLines(backgroundTasks, isNew, routineLinks ? botId : null);
  const spoken = message.role === "bot" && message.voice === true;
  const metaLines = [...(spoken ? [voiceLine()] : []), ...skillLines, ...taskLines];
  // A card draws no bubble to hang the lines under, so they stand alone below it.
  const withSkillLines = (card: ReactNode) =>
    metaLines.length > 0 ? (
      <View style={{ gap: 8, width: "100%" }}>
        {card}
        <BubbleMeta lines={metaLines} standalone />
      </View>
    ) : (
      card
    );
  const computerBlock = message.blocks.find(
    (block): block is Extract<MessageBlock, { kind: "computer" }> => block.kind === "computer",
  );
  if (computerBlock) {
    return withSkillLines(
      <ComputerCard
        block={computerBlock}
        onOpen={takeoverLive && onOpenComputer ? () => onOpenComputer(cardBotId) : undefined}
        waitingOn={takeoverWaitingOn}
        accessibilityActions={actionProps.accessibilityActions}
        onAccessibilityAction={actionProps.onAccessibilityAction}
      />,
    );
  }
  const appConnectBlocks = message.blocks.filter(
    (block): block is Extract<MessageBlock, { kind: "app_connect" }> =>
      block.kind === "app_connect",
  );
  const choice = message.blocks.find(
    (block): block is Extract<MessageBlock, { kind: "choice" }> => block.kind === "choice",
  );
  if (choice) {
    return withSkillLines(<ChoiceCard key={message.id} botId={cardBotId} block={choice} />);
  }
  const questionCard = questionCardOf(message.blocks);
  const secretAsk = message.blocks.find(
    (block): block is Extract<MessageBlock, { kind: "ask" }> =>
      block.kind === "ask" && isSecretAskBlock(block),
  );
  if (questionCard || secretAsk) {
    return (
      <View style={{ gap: 8, width: "100%" }}>
        {questionCard ? (
          <QuestionCard
            key={message.id}
            block={questionCard.block}
            form={questionCard.form}
            messageId={message.id}
            canAnswer={canAnswer}
            onAnswer={(answer) => onAnswer(message, answer)}
            questionProps={actionProps}
          />
        ) : secretAsk ? (
          <SecretAskBlock
            ask={secretAsk}
            actionProps={actionProps}
            canAnswer={canAnswer}
            onAnswer={(answer) => onAnswer(message, answer)}
          />
        ) : null}
        {appConnectBlocks.map((block, index) => (
          <AppConnectCard
            key={`${block.provider}-${index}`}
            botId={cardBotId}
            block={block}
            accessibilityActions={actionProps.accessibilityActions}
            onAccessibilityAction={actionProps.onAccessibilityAction}
          />
        ))}
        {metaLines.length > 0 ? <BubbleMeta lines={metaLines} standalone /> : null}
      </View>
    );
  }
  // An aside is a note between messages, not something a bot said: like the
  // web transcript it carries no author, no bubble and no message actions.
  const channelMessage = message.blocks.find(
    (block): block is Extract<MessageBlock, { kind: "channel_message" }> =>
      block.kind === "channel_message",
  );
  if (channelMessage) {
    return withSkillLines(
      <Interstitial avatars={null}>
        {`${messagingProviderLabel(channelMessage.provider, channelMessage.transport)} · ${
          channelMessage.fromLabel
        }: ${channelMessage.text}`}
      </Interstitial>,
    );
  }
  const metaNote = message.blocks.find(
    (block): block is Extract<MessageBlock, { kind: "meta" }> => block.kind === "meta",
  );
  if (metaNote) {
    return withSkillLines(<Interstitial avatars={null}>{metaNote.text}</Interstitial>);
  }
  const special = message.blocks.find(
    (block): block is Extract<MessageBlock, { kind: "child_bot" }> => block.kind === "child_bot",
  );
  if (special) {
    const removed = special.status === "deleted" || special.status === "archived";
    return withSkillLines(
      <Pressable
        {...actionProps}
        onPress={
          removed ? undefined : () => onOpenBot(special.botId ?? "", special.name ?? t("Bot"))
        }
        style={{ width: "90%", opacity: removed ? 0.6 : 1 }}
      >
        <Surface style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <Text
              style={{
                color: tokens.foreground,
                fontSize: 15,
                fontWeight: "600",
              }}
            >
              {special.name || t("Bot")}
            </Text>
            <Text
              style={{
                color: removed ? tokens.destructive : tokens.success,
                ...nativeTextStyle("label"),
              }}
            >
              {special.status === "archived"
                ? t("archived")
                : special.status === "deleted"
                  ? t("deleted")
                  : t("bot")}
            </Text>
          </View>
          <Text style={{ color: tokens.mutedForeground, marginTop: 8, ...nativeTextStyle("meta") }}>
            {removed
              ? special.status === "archived"
                ? t("Archived. Chat, memory, and files kept.")
                : t("Removed with chat, computer, and memory.")
              : special.title || t("Opened its thread.")}
          </Text>
        </Surface>
      </Pressable>,
    );
  }
  if (appConnectBlocks.length > 0 && appConnectBlocks.length === message.blocks.length) {
    return (
      <View style={{ gap: 8, width: "100%" }}>
        {appConnectBlocks.map((block, index) => (
          <AppConnectCard
            key={`${block.provider}-${index}`}
            botId={cardBotId}
            block={block}
            accessibilityActions={actionProps.accessibilityActions}
            onAccessibilityAction={actionProps.onAccessibilityAction}
          />
        ))}
        {metaLines.length > 0 ? <BubbleMeta lines={metaLines} standalone /> : null}
      </View>
    );
  }
  const widgets = message.blocks.filter((block) => block.kind === "widget");
  if (widgets.length > 0) {
    return (
      <View style={{ gap: 8, width: "100%" }}>
        {widgets.map((block, index) => (
          <WidgetCard key={index} block={block} artifactTarget={artifactTarget} />
        ))}
        {metaLines.length > 0 ? <BubbleMeta lines={metaLines} standalone /> : null}
      </View>
    );
  }
  const askBlock = message.blocks.find(
    (block): block is Extract<MessageBlock, { kind: "ask" }> =>
      block.kind === "ask" && Boolean(block.actions?.length),
  );
  if (askBlock) {
    return (
      <View style={{ gap: 8, width: "100%" }}>
        <ApprovalCard
          threadKey={groupId ?? botId}
          block={askBlock}
          cardId={message.id}
          cardBotId={cardBotId}
          routineLinks={routineLinks}
          canAnswer={canAnswer}
          viewerUserId={viewerUserId}
          actionProps={actionProps}
          onAnswer={(answer, edits) => onAnswer(message, answer, edits)}
        />
        {appConnectBlocks.map((block, index) => (
          <AppConnectCard
            key={`${block.provider}-${index}`}
            botId={cardBotId}
            block={block}
            accessibilityActions={actionProps.accessibilityActions}
            onAccessibilityAction={actionProps.onAccessibilityAction}
          />
        ))}
        {metaLines.length > 0 ? <BubbleMeta lines={metaLines} standalone /> : null}
      </View>
    );
  }
  const attachments = message.blocks.filter(
    (block) => block.kind === "image" || block.kind === "file",
  );
  const shownBlocks = previewedUrl
    ? blocksWithoutPreviewedLinkLine(message.blocks, previewedUrl)
    : message.blocks;
  const caption = shownBlocks
    .flatMap((block) => {
      if (block.kind === "channel_message" && block.text) {
        return [
          `${messagingProviderLabel(block.provider, block.transport)} · ${block.fromLabel}: ${block.text}`,
        ];
      }
      return block.kind === "text" && block.text ? [block.text] : [];
    })
    .join("\n");
  if (attachments.length > 0) {
    const images = imageStack?.images ?? imagesOf(message, message.id);
    const files = attachments.filter((attachment) => attachment.kind === "file");
    const ink = message.role === "user" ? tokens.chatUserForeground : tokens.foreground;
    const surfaceStyle = {
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 8,
      ...(message.role === "user" ? { backgroundColor: tokens.chatUser } : null),
    };
    const quote = replyQuote(message, replyPreview);
    const openImage = (zoomed: boolean) => {
      const payload = {
        images: [...images].reverse(),
        author: authorName,
        target: artifactTarget,
        zoomed,
      };
      if (openImageViewer) openImageViewer(payload);
      else setImageViewerPayload(payload);
    };
    const words =
      quote || caption ? (
        <>
          {quote ? (
            <Text
              style={{
                color: message.role === "user" ? tokens.chatUserForeground : tokens.mutedForeground,
                ...nativeTextStyle("meta"),
              }}
              numberOfLines={2}
            >
              {quote}
            </Text>
          ) : null}
          {caption ? (
            <Text style={{ color: ink, ...nativeTextStyle("body") }}>{caption}</Text>
          ) : null}
        </>
      ) : null;
    // The author now lives in the row above (`MessageRow`). With images, the words are a bubble and
    // the images a stack outside it; the files and cards stay in a bubble of their own.
    return (
      <View
        style={{
          maxWidth: "100%",
          gap: 8,
          alignSelf: message.role === "user" && !incoming ? "flex-end" : "flex-start",
          alignItems: message.role === "user" && !incoming ? "flex-end" : "flex-start",
        }}
      >
        {images.length > 0 && words && imagePart !== "images" ? (
          <Surface style={surfaceStyle}>{words}</Surface>
        ) : null}
        {images.length > 0 && imagePart !== "words" ? (
          <ImageStack
            images={images}
            target={artifactTarget}
            align={message.role === "user" && !incoming ? "end" : "start"}
            mono={mono || message.role === "user"}
            author={authorName}
            arrival={imageArrival ?? false}
            onOpen={openImage}
            zoom={!openImageViewer}
            onLongPress={(imageActionProps ?? actionProps).onLongPress}
            accessibilityActions={(imageActionProps ?? actionProps).accessibilityActions}
            onAccessibilityAction={(imageActionProps ?? actionProps).onAccessibilityAction}
          />
        ) : null}
        {imagePart === "images" ? null : files.length > 0 ||
          appConnectBlocks.length > 0 ||
          (images.length === 0 && words) ? (
          <Surface style={surfaceStyle}>
            {images.length === 0 ? words : null}
            {files.map((attachment, index) => (
              <Pressable
                {...actionProps}
                key={`${attachment.artifactId ?? attachment.name ?? "file"}-${index}`}
                onPress={() =>
                  attachment.artifactId
                    ? opensInReader(
                        { name: attachment.name ?? "", mimeType: attachment.mimeType ?? "" },
                        Platform.OS === "ios",
                      )
                      ? onPreviewMarkdown({
                          artifactId: attachment.artifactId,
                          name: attachment.name ?? t("File"),
                          mimeType: attachment.mimeType ?? "",
                        })
                      : void openMobileArtifact(
                          artifactTarget,
                          attachment.artifactId,
                          attachment.name ?? t("File"),
                          attachment.mimeType ?? "text/plain",
                        ).catch((err) =>
                          Alert.alert(t("Could not open file"), failureText(err, t("Try again."))),
                        )
                    : undefined
                }
              >
                <Text style={{ color: ink, ...nativeTextStyle("body") }}>
                  📎 {attachment.name ?? t("File")}
                </Text>
                {attachment.kind === "file" && attachment.size ? (
                  <Text
                    style={{
                      color:
                        message.role === "user"
                          ? tokens.chatUserForeground
                          : tokens.mutedForeground,
                      marginTop: 4,
                      ...nativeTextStyle("meta"),
                    }}
                  >
                    {attachment.mimeType ?? "file"} · {attachment.size} bytes
                  </Text>
                ) : null}
              </Pressable>
            ))}
            {appConnectBlocks.map((block, index) => (
              <AppConnectCard
                key={`${block.provider}-${index}`}
                botId={cardBotId}
                block={block}
                accessibilityActions={actionProps.accessibilityActions}
                onAccessibilityAction={actionProps.onAccessibilityAction}
              />
            ))}
            {metaLines.length > 0 ? <BubbleMeta lines={metaLines} /> : null}
          </Surface>
        ) : metaLines.length > 0 ? (
          <BubbleMeta lines={metaLines} standalone />
        ) : null}
      </View>
    );
  }
  const segments = messagePresentationSegments(shownBlocks, showSteps);
  const live = isLiveMessage(message);
  const firstContent = segments.findIndex((segment) => segment.kind === "content");
  const lastContent = skillLineSegment(
    segments.map((segment) =>
      segment.kind === "content" ? blockText({ ...message, blocks: segment.blocks }) : "",
    ),
  );
  return (
    <View style={{ gap: 8, width: "100%" }}>
      {segments.map((segment, index) =>
        segment.kind === "steps" ? (
          <AgentSteps
            key={`${message.id}-steps-${index}`}
            block={segment.block}
            live={live}
            onOpenSession={onOpenSession}
          />
        ) : (
          <MessageText
            key={`${message.id}-content-${index}`}
            message={{ ...message, blocks: segment.blocks }}
            replyPreview={index === firstContent ? replyPreview : undefined}
            actionProps={actionProps}
            mono={mono}
            incoming={incoming}
            meta={index === lastContent ? metaLines : undefined}
            mentions={mentions}
          />
        ),
      )}
      {appConnectBlocks.map((block, index) => (
        <AppConnectCard
          key={`${block.provider}-${index}`}
          botId={cardBotId}
          block={block}
          accessibilityActions={actionProps.accessibilityActions}
          onAccessibilityAction={actionProps.onAccessibilityAction}
        />
      ))}
      {lastContent < 0 && metaLines.length > 0 ? <BubbleMeta lines={metaLines} standalone /> : null}
    </View>
  );
});

const NO_ACTIONS: MessageActionProps = { onLongPress: () => {} };

type OpenedSession = { title: string; load: () => Promise<SessionEntry[]>; runId?: string };

const ItemRow = memo(function ItemRow({
  row,
  botId,
  groupId,
  botName,
  bots,
  members,
  isNew,
  canAnswer,
  viewerUserId,
  onAnswer,
  actionProps,
  readOnly = false,
}: {
  row: ThreadRow;
  botId: string;
  groupId?: string;
  botName?: string;
  bots: MobileBot[];
  members?: MobileSnapshot["members"];
  isNew: boolean;
  canAnswer: boolean;
  viewerUserId?: string;
  onAnswer?: (item: { id: string }, answer: string, edits?: CardEdits) => Promise<void>;
  /** The actions of a routine's shown result; a row without them keeps its entrance only. */
  actionProps?: MessageActionProps;
  readOnly?: boolean;
}) {
  const tokens = mobileTokens();
  const { t } = useI18n();
  const router = useRouter();
  const [session, setSession] = useState<OpenedSession | null>(null);
  const { item } = row;
  const avatarOf = (id: string | undefined) => {
    const member = members?.find((candidate) => candidate.botId === id);
    return {
      identity: id,
      character: member
        ? member.avatarCharacter
        : bots.find((bot) => bot.id === id)?.avatarCharacter,
    };
  };
  const openPeerMessages = readOnly
    ? undefined
    : (ownBotId: string, peerBotId: string, peer: string) =>
        router.push({
          pathname: "/peer-messages",
          params: {
            botId: ownBotId,
            botName: memberName(members, ownBotId) ?? botName ?? "",
            botCharacter: avatarOf(ownBotId).character ?? undefined,
            peerBotId,
            peerBotName: peer,
            peerCharacter: avatarOf(peerBotId).character ?? undefined,
          },
        });
  const failureFix = (failedBotId: string, failure: RunFailureKind) => {
    if (readOnly) return undefined;
    const ownBotIds = bots.flatMap((bot) => (bot.isOwner ? [bot.id] : []));
    const repair = failureRepair(failedBotId, failure, ownBotIds);
    if (repair === "connections") return () => router.push("/providers");
    if (repair === "model")
      return () => router.push({ pathname: "/bot-model", params: { botId: failedBotId } });
    return undefined;
  };
  const body = (() => {
    switch (item.kind) {
      case "message":
        return null;
      case "failure": {
        const inGroup = Boolean(groupId);
        const named = inGroup && !row.cutsReply;
        return (
          <MessageRow
            avatar={
              // Level with the sentence, under the name.
              <View style={{ paddingTop: 24 }}>
                <BotAvatar {...avatarOf(item.botId)} size={sizes.message} />
              </View>
            }
            author={memberName(members, item.botId) ?? botName}
            showAuthor={named}
            showAvatar={named}
            mono={!inGroup}
            style={{ alignItems: "flex-start" }}
          >
            {/* Under the bot's name, as its bubbles' text is. */}
            <View style={inGroup ? { paddingStart: 12 } : undefined}>
              <RunFailureLine
                item={item}
                settled={row.settled}
                onFix={failureFix(item.botId, item.failure)}
              />
            </View>
          </MessageRow>
        );
      }
      case "routine": {
        const role = row.routine;
        if (role?.kind === "message") {
          const inGroup = Boolean(groupId);
          const openRun = () => setSession(runSession(item));
          return (
            <>
              {inGroup ? null : <OriginText title={item.name} alignEnd={false} onPress={openRun} />}
              <MessageRow
                avatar={<BotAvatar {...avatarOf(item.botId)} size={sizes.message} />}
                author={
                  <>
                    {memberName(members, item.botId) ?? botName}
                    <Text style={{ color: tokens.mutedForeground }}>
                      {" · "}
                      <Text accessibilityRole="button" onPress={openRun} suppressHighlighting>
                        {item.name}
                      </Text>
                    </Text>
                  </>
                }
                showAuthor={inGroup && row.firstOfGroup}
                showAvatar={inGroup && row.lastOfGroup}
                mono={!inGroup}
              >
                <RoutineBubble
                  item={item}
                  text={role.text}
                  groupId={groupId}
                  botId={botId}
                  isNew={isNew}
                  mono={!inGroup}
                  actionProps={actionProps}
                />
              </MessageRow>
            </>
          );
        }
        return role ? (
          <RoutineFailureLine
            item={item}
            count={role.count}
            since={role.since}
            settled={row.settled}
            onFix={
              item.finished?.failure ? failureFix(item.botId, item.finished.failure) : undefined
            }
            onOpen={() => setSession(runSession(item))}
          />
        ) : null;
      }
      case "handoff": {
        const from = memberName(members, item.fromBotId) ?? t("bot");
        const to = memberName(members, item.toBotId) ?? t("bot");
        const label = t("{from} messaged {to}", { from, to });
        return <HandoffDivider>{item.text ? `${label} · ${item.text}` : label}</HandoffDivider>;
      }
      case "botMessage": {
        const sent = item.direction === "sent";
        const ownBotId = sent ? item.botId : botId;
        const peerBotId = item.peer.kind === "bot" ? item.peer.botId : undefined;
        const card = botMessageCard(item);
        const peerThread = readOnly ? null : card.peerThread;
        const pair = sent ? [ownBotId, peerBotId] : [peerBotId, ownBotId];
        const pairItems = pair.map(avatarOf);
        return (
          <Interstitial
            accessibilityLabel={card.label}
            avatars={<StackedAvatars items={pairItems} size={sizes.interstitial} />}
            hitSlop={{ top: 5, bottom: 5, left: 8, right: 8 }}
            style={card.muted ? { opacity: 0.6 } : undefined}
            onPress={
              openPeerMessages && peerBotId
                ? () => openPeerMessages(ownBotId, peerBotId, item.peer.name)
                : undefined
            }
          >
            {card.before}
            {peerThread ? (
              <Text accessibilityRole="link" onPress={() => openChat(peerThread)}>
                {card.peer}
              </Text>
            ) : (
              card.peer
            )}
            {card.after}
          </Interstitial>
        );
      }
      case "divider":
        return <DividerRow reason={item.reason} />;
      case "effect": {
        const { card } = item;
        if (!card) return null;
        return (
          <ApprovalCard
            threadKey={groupId ?? botId}
            block={card}
            cardId={item.id}
            cardBotId={item.botId ?? botId}
            routineLinks={!sharedWithMe(bots.find((bot) => bot.id === (item.botId ?? botId)))}
            canAnswer={!readOnly && canAnswer}
            viewerUserId={viewerUserId}
            actionProps={NO_ACTIONS}
            onAnswer={async (answer, edits) => {
              await onAnswer?.(item, answer, edits);
            }}
          />
        );
      }
      case "note":
        return <NoteRow item={item} isNew={isNew} />;
    }
  })();
  return (
    <>
      {body}
      {session ? (
        <SessionSheet
          session={session}
          botId={botId}
          groupId={groupId}
          bots={bots}
          members={members}
          onClose={() => setSession(null)}
        />
      ) : null}
    </>
  );
});

function DividerRow({ reason }: { reason: Extract<ThreadItem, { kind: "divider" }>["reason"] }) {
  const tokens = mobileTokens();
  const { t } = useI18n();
  const rule = (
    <View style={{ flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: tokens.border }} />
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      {rule}
      <Text style={{ color: tokens.mutedForeground, ...nativeTextStyle("label") }}>
        {reason === "compaction"
          ? t("Earlier messages summarized")
          : reason === "rewind"
            ? t("Message edited")
            : t("Conversation cleared")}
      </Text>
      {rule}
    </View>
  );
}

function NoteRow({ item, isNew }: { item: NoteItem; isNew: boolean }) {
  const router = useRouter();
  if (item.type === "system.note") {
    return <Interstitial avatars={null}>{item.payload.text}</Interstitial>;
  }
  if (item.type === "home_widget.deleted") {
    return (
      <BubbleMeta
        lines={[
          {
            id: item.id,
            label: t("Widget deleted · {title}", { title: item.payload.title }),
            icon: { ios: "trash", android: "trash-outline" },
            live: isNew,
          },
        ]}
        standalone
      />
    );
  }
  if (item.type === "skill.learnt") {
    const { skillId, name, change } = item.payload;
    return (
      <BubbleMeta lines={[skillLineMeta({ skillId, name, change }, isNew, router)]} standalone />
    );
  }
  const memory = memoryNoteLine(item);
  if (memory) {
    return (
      <BubbleMeta
        lines={[
          {
            id: item.id,
            label: memory,
            icon: { ios: "person.2", android: "people-outline" },
            live: isNew,
          },
        ]}
        standalone
      />
    );
  }
  return null;
}

function OriginLabel({
  session,
  alignEnd,
  botId,
  groupId,
  bots,
  members,
}: {
  session: OpenedSession;
  alignEnd: boolean;
  botId: string;
  groupId?: string;
  bots: MobileBot[];
  members?: MobileSnapshot["members"];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <OriginText title={session.title} alignEnd={alignEnd} onPress={() => setOpen(true)} />
      {open ? (
        <SessionSheet
          session={session}
          botId={botId}
          groupId={groupId}
          bots={bots}
          members={members}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function OriginText({
  title,
  alignEnd,
  onPress,
}: {
  title: string;
  alignEnd: boolean;
  onPress: () => void;
}) {
  const tokens = mobileTokens();
  return (
    <Text
      accessibilityRole="button"
      onPress={onPress}
      suppressHighlighting
      style={{
        alignSelf: alignEnd ? "flex-end" : "flex-start",
        marginBottom: 4,
        color: tokens.mutedForeground,
        ...nativeTextStyle("label"),
      }}
    >
      {title}
    </Text>
  );
}

function sessionEntries(sessionId: string): Promise<SessionEntry[]> {
  return rpc<{ entries: SessionEntry[] }>("sessions/entries", { sessionId }).then(
    (result) => result.entries,
  );
}

function SessionSheet({
  session,
  botId,
  groupId,
  bots,
  members,
  onClose,
}: {
  session: OpenedSession;
  botId: string;
  groupId?: string;
  bots: MobileBot[];
  members?: MobileSnapshot["members"];
  onClose: () => void;
}) {
  const tokens = mobileTokens();
  const router = useRouter();
  const colorScheme = useResolvedAppearance();
  const { t } = useI18n();
  const showSteps = useDebugMode();
  const [entries, setEntries] = useState<SessionEntry[] | "failed" | null>(null);
  // The sheet is a native modal: it closes first, and the viewer opens once it is gone. Only iOS
  // reports the end of the dismissal.
  const [viewing, setViewing] = useState<ImageViewerPayload | null>(null);
  const openViewer = (payload: ImageViewerPayload) => {
    if (Platform.OS === "ios") {
      setViewing(payload);
      return;
    }
    setImageViewerPayload(payload);
    onClose();
    router.push(IMAGE_VIEWER_HREF);
  };
  useEffect(() => {
    let open = true;
    session.load().then(
      (loaded) => open && setEntries(loaded),
      () => open && setEntries("failed"),
    );
    return () => {
      open = false;
    };
  }, [session]);
  const rows = useMemo(
    () =>
      Array.isArray(entries)
        ? projectThreadView(entries, {
            rendersNothing: (item) =>
              drawsNothing(item, (blocks) => hasVisibleMessagePresentation(blocks, showSteps)) ||
              isViewedRunLine(item, session.runId),
          }).rows
        : [],
    [entries, showSteps, session.runId],
  );
  const report =
    Array.isArray(entries) && session.runId ? unshownRunReport(entries, session.runId) : undefined;
  const botNameOf = (id: string) =>
    members?.find((member) => member.botId === id)?.name ?? t("Bot");
  return (
    <PreviewSheet
      title={session.title}
      onClose={onClose}
      visible={!viewing}
      onDismiss={() => {
        if (!viewing) return;
        setImageViewerPayload(viewing);
        onClose();
        router.push(IMAGE_VIEWER_HREF);
      }}
    >
      <View style={{ paddingTop: 16 }}>
        {entries === null ? <ActivityIndicator color={tokens.mutedForeground} /> : null}
        {entries === "failed" ? (
          <Text style={{ color: tokens.destructive, ...nativeTextStyle("meta") }}>
            {t("Could not load this chat")}
          </Text>
        ) : null}
        {rows.map((row, index) => (
          <View
            key={row.item.id}
            style={{ marginTop: index === 0 ? 0 : row.firstOfGroup ? GROUP_GAP : WITHIN_GROUP_GAP }}
          >
            {row.item.kind === "message" ? (
              <MessageBubble
                botId={botId}
                groupId={groupId}
                message={row.item}
                canAnswer={false}
                onAnswer={async () => {}}
                onOpenBot={() => {}}
                onPreviewMarkdown={() => {}}
                actionProps={NO_ACTIONS}
                isNew={false}
                authorName={
                  row.item.role === "bot"
                    ? botNameOf(row.item.botId)
                    : (row.item.agent?.name ?? t("You"))
                }
                openImageViewer={openViewer}
              />
            ) : (
              <ItemRow
                row={row}
                botId={botId}
                groupId={groupId}
                bots={bots}
                members={members}
                isNew={false}
                canAnswer={false}
                readOnly
              />
            )}
            {row.item.kind === "message" &&
            row.item.role === "user" &&
            row.item.agent &&
            row.lastOfGroup ? (
              <AgentLabel name={row.item.agent.name} />
            ) : null}
          </View>
        ))}
        {report ? (
          <View style={{ marginTop: rows.length > 0 ? GROUP_GAP : 0 }}>
            <ChatMarkdown palette={tokens} colorScheme={colorScheme}>
              {truncateMarkdownForRender(report)}
            </ChatMarkdown>
          </View>
        ) : null}
      </View>
    </PreviewSheet>
  );
}

function useSkillLines(message: MobileMessage, isNew: boolean): BotBubbleMeta[] {
  useI18n();
  const router = useRouter();
  const skillLines = skillSourcesOf(message.blocks);
  const skillsAtMount = useRef(skillLines.length);
  const skillsLive = isNew || skillLines.length > skillsAtMount.current;
  return skillLines.map((line) => skillLineMeta(line, skillsLive, router));
}

const NO_TASK_LINES: ReadonlyMap<string, readonly BackgroundTask[]> = new Map();

/**
 * A line per running background task under the message that launched it: "name · Running" with a
 * turning arc, opening the bot's Activity. A task already running when the message is drawn is
 * read as history, so only one that starts while the thread is open rises in. No link when the
 * bot's page is not yours (`botId` null).
 */
function useBackgroundTaskLines(
  tasks: readonly BackgroundTask[] | undefined,
  isNew: boolean,
  botId: string | null,
): BotBubbleMeta[] {
  useI18n();
  const router = useRouter();
  const atMount = useRef(new Set(tasks?.map((task) => task.runId)));
  return (tasks ?? []).map((task) => ({
    id: `task:${task.runId}`,
    label: `${task.label ?? t("Message")} · ${t("Running")}`,
    icon: "spinner",
    onPress: botId ? () => router.push({ pathname: "/bot", params: { botId } }) : undefined,
    live: isNew || !atMount.current.has(task.runId),
  }));
}

function voiceLine(): BotBubbleMeta {
  return {
    id: "voice",
    label: t("Voice"),
    icon: "voice",
  };
}

function skillLineMeta(
  line: { skillId: string; name: string; change: "learned" | "updated" | "deleted" },
  live: boolean,
  router: ReturnType<typeof useRouter>,
): BotBubbleMeta {
  return {
    id: `${line.skillId}:${line.change}`,
    label:
      line.change === "learned"
        ? t("Skill learned · {name}", { name: line.name })
        : line.change === "updated"
          ? t("Skill updated · {name}", { name: line.name })
          : t("Skill deleted · {name}", { name: line.name }),
    icon: { ios: "book", android: "book-outline" },
    onPress:
      line.change === "deleted"
        ? undefined
        : () =>
            void skillLineRoute(line, () =>
              rpc<AgentSkillCatalogEntry[]>("agentSkills/list").catch(() => []),
            ).then((route) => router.push(route)),
    live,
  };
}

/** The skill and task lines of a message whose link card took its bubble's place, standing alone under the card. */
function CardSkillLines({
  message,
  isNew,
  backgroundTasks,
  taskBotId,
}: {
  message: MobileMessage;
  isNew: boolean;
  backgroundTasks?: readonly BackgroundTask[];
  taskBotId: string | null;
}) {
  const skillLines = useSkillLines(message, isNew);
  const taskLines = useBackgroundTaskLines(backgroundTasks, isNew, taskBotId);
  const lines = taskLines.length > 0 ? [...skillLines, ...taskLines] : skillLines;
  return lines.length > 0 ? <BubbleMeta lines={lines} standalone /> : null;
}

function runSession(item: RoutineItem): OpenedSession {
  return {
    title: item.name,
    runId: item.runId,
    load: () =>
      rpc<{ entries: SessionEntry[] }>("runs/entries", { runId: item.runId }).then(
        (result) => result.entries,
      ),
  };
}

function RoutineFailureLine({
  item,
  count: failures,
  since,
  settled = false,
  onFix,
  onOpen,
}: {
  item: RoutineItem;
  count: number;
  since: string;
  /** The bot ended another run since. */
  settled?: boolean;
  onFix?: () => void;
  onOpen: () => void;
}) {
  const tokens = mobileTokens();
  const { t } = useI18n();
  const failure = item.finished?.failure ?? null;
  const reason = failureReason(failure);
  const count =
    failures > 1
      ? t("{count} failures since {time}", {
          count: failures,
          time: failureSinceLabel(since, item.ts, dateLocaleForUi()),
        })
      : null;
  const line = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[item.name, reason ?? t("Failed"), count].filter(Boolean).join(", ")}
      onPress={onOpen}
      unstable_pressDelay={130}
      style={({ pressed }) => ({
        minHeight: 44,
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 10,
        marginHorizontal: -8,
        paddingHorizontal: 8,
        paddingVertical: 12,
        borderRadius: radii.row,
        backgroundColor: pressed ? tokens.secondary : "transparent",
      })}
    >
      <FailureCross settled={settled} />
      {/* The count goes under the reason rather than squeeze it. */}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: tokens.foreground, ...nativeTextStyle("rowName", { weight: 500 }) }}>
          {item.name}
          {reason ? (
            <Text
              style={{
                color: tokens.mutedForeground,
                ...nativeTextStyle("rowName", { weight: 400 }),
              }}
            >{` · ${reason}`}</Text>
          ) : null}
        </Text>
        {count ? (
          <Text
            style={{
              color: tokens.mutedForeground,
              ...nativeTextStyle("time"),
              fontVariant: ["tabular-nums"],
            }}
          >
            {count}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
  if (!failure || !onFix || settled) return line;
  return (
    <View>
      {line}
      {/* Under the routine's name, past the cross and its gap. */}
      <View style={{ alignItems: "flex-start", paddingStart: 28, paddingBottom: 8 }}>
        <FailureFix failure={failure} onFix={onFix} />
      </View>
    </View>
  );
}

/** The quote of the message a reply answers, above its bubble (or its card), unfilled. */
function ReplyQuote({
  message,
  replyPreview,
}: {
  message: MobileMessage;
  replyPreview?: MobileMessage;
}) {
  const tokens = mobileTokens();
  const quote = replyQuote(message, replyPreview);
  if (!quote) return null;
  return (
    <Text
      numberOfLines={2}
      style={{
        marginBottom: 6,
        color: tokens.mutedForeground,
        ...nativeTextStyle("meta"),
      }}
    >
      {quote}
    </Text>
  );
}

function replyQuote(message: MobileMessage, replyPreview: MobileMessage | undefined): string {
  const replyTo = message.role === "user" ? message.replyTo : undefined;
  if (!replyTo) return "";
  if (replyPreview) return previewMessageText(replyPreview, replyTo.quote);
  return replyTo.quote ? `“${replyTo.quote}”` : "";
}

/**
 * What was said: the person's words in the `chatUser` bubble, a bot's in its
 * `muted` narration bubble (design contract § Grouping — "1 message = 1
 * bubble") — never both in the same box. The reply preview stays above the
 * bubble, aligned on its edge, unfilled.
 */
function MessageText({
  message,
  replyPreview,
  actionProps,
  mono = false,
  incoming = false,
  meta,
  mentions,
}: {
  message: MobileMessage;
  replyPreview?: MobileMessage;
  actionProps: MessageActionProps;
  mono?: boolean;
  /** Another person's words: their bubble on the leading edge. */
  incoming?: boolean;
  /** The skill lines under its last bubble. */
  meta?: readonly BotBubbleMeta[];
  /** The whole message's link mentions: a segment's blocks may not carry them. */
  mentions?: NativeLinkMentions;
}) {
  const colorScheme = useResolvedAppearance();
  const tokens = mobileTokens();
  const contentText = blockText(message);
  if (!contentText) return null;
  const parent = <ReplyQuote message={message} replyPreview={replyPreview} />;
  // `onLongPress` is deliberately left out here: the row-level RNGH gesture
  // (`AnimatedMessageBubble`) owns the long press for a plain text bubble,
  // and mixing the RN responder with RNGH on the same view is exactly what
  // the design-motion spec's transverse rules forbid. Accessibility actions
  // still live on the bubble itself.
  if (message.role === "user") {
    return (
      <View style={{ alignItems: incoming ? "flex-start" : "flex-end" }}>
        {parent}
        <UserBubble
          agent={!!message.agent}
          style={incoming ? { alignSelf: "flex-start" } : undefined}
          accessibilityActions={actionProps.accessibilityActions}
          onAccessibilityAction={actionProps.onAccessibilityAction}
        >
          {/* The long press is the row gesture's (AnimatedMessageBubble), not the text's. */}
          <LinkifiedText ink={tokens.chatUserForeground} mentions={mentions}>
            {contentText}
          </LinkifiedText>
        </UserBubble>
      </View>
    );
  }
  return (
    <View style={{ alignItems: "flex-start", minWidth: 0, maxWidth: "100%" }}>
      {parent}
      <BotBubble
        accessibilityActions={actionProps.accessibilityActions}
        onAccessibilityAction={actionProps.onAccessibilityAction}
        mono={mono}
        meta={meta}
      >
        <ChatMarkdown
          allowImages={!message.voice}
          palette={tokens}
          colorScheme={colorScheme}
          streaming={isLiveMessage(message)}
          inBubble
          mentions={mentions}
        >
          {contentText}
        </ChatMarkdown>
      </BotBubble>
    </View>
  );
}

/** A routine's shown result, with the link mentions and card the server wrote for it. */
function RoutineBubble({
  item,
  text,
  groupId,
  botId,
  isNew,
  mono,
  actionProps,
}: {
  item: RoutineItem;
  text: string;
  groupId: string | undefined;
  botId: string | undefined;
  isNew: boolean;
  mono: boolean;
  actionProps: MessageActionProps | undefined;
}) {
  const tokens = mobileTokens();
  const colorScheme = useResolvedAppearance();
  const links = item.links ?? [];
  const mentionsKey = linkMentionsKey({ role: "bot", blocks: links });
  const target = useMemo<MobileArtifactTarget>(
    () => (groupId ? { groupId } : { botId: botId ?? item.botId }),
    [groupId, botId, item.botId],
  );
  const mentions = useMemo<NativeLinkMentions | undefined>(() => {
    const lookup = linkMentionsOf({ role: "bot", blocks: links });
    return (
      lookup && {
        ...lookup,
        icon: (artifactId, tint) => (
          <LinkMentionIcon target={target} artifactId={artifactId} tint={tint} />
        ),
      }
    );
  }, [mentionsKey, target]);
  const card = linkPreviewCardOf({ role: "bot", blocks: links });
  // Without the line that is only the card's link, as a message's bubble draws it.
  const shown = card ? textWithoutPreviewedLinkLine(text, card.url) : text;
  const press = actionProps ?? NO_ACTIONS;
  return (
    <View style={{ gap: 4 }}>
      {shown ? (
        <AnimatedMessageBubble
          variant="bot"
          isNew={isNew}
          entranceOnly={!actionProps}
          onLongPress={press.onLongPress}
          accessibilityActions={press.accessibilityActions}
          onAccessibilityAction={press.onAccessibilityAction}
        >
          <BotBubble
            mono={mono}
            accessibilityActions={press.accessibilityActions}
            onAccessibilityAction={press.onAccessibilityAction}
          >
            <ChatMarkdown
              allowImages={false}
              palette={tokens}
              colorScheme={colorScheme}
              inBubble
              mentions={mentions}
            >
              {truncateMarkdownForRender(shown)}
            </ChatMarkdown>
          </BotBubble>
        </AnimatedMessageBubble>
      ) : null}
      {card ? (
        <MessageArrival isNew={isNew}>
          <LinkPreviewCard
            card={card}
            target={target}
            mono={mono}
            align="start"
            onLongPress={press.onLongPress}
            accessibilityActions={press.accessibilityActions}
            onAccessibilityAction={press.onAccessibilityAction}
          />
        </MessageArrival>
      ) : null}
    </View>
  );
}
