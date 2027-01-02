import type { PendingItem, SpaceBot, VoiceStatus } from "@tangow/contracts";
import type { LiveVoiceEnd, ThreadView, VoiceWords } from "@tangow/core";
import {
  botOf,
  followVoiceWords,
  lastVoiceReply,
  liveVoiceFailureOf,
  ownThreadCards,
  QUIET_TURN,
  readingTime,
  rosterWaitsOnSecret,
  speakable,
  speechFromBlocks,
  unwrittenWords,
  WORDS_SETTLE_MS,
  waitsOnSecret,
} from "@tangow/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { desktopBridge } from "../../lib/desktop";
import { dictation } from "../../lib/dictation";
import { openLiveVoice } from "../../lib/live-voice";
import { rpc } from "../../lib/rpc";
import type { ThreadState } from "../../lib/thread-events";
import type { MessageItem } from "../../lib/thread-items";
import { botIdOf } from "../../lib/thread-items";
import { speaker } from "../../lib/tts";
import type { Roster } from "./use-roster";
import { isWorking } from "./use-thread-view";
import { focusWhatPillTook, wasPillPressed } from "./voice-pill-focus";

type VoiceBot = { id: string; spaceId: string };

type VoiceMode =
  | { kind: "off" }
  | {
      kind: "live";
      phase: "opening" | "on" | "paused";
      bot: VoiceBot;
      /** It opens again after a pause. */
      resumed?: boolean;
      /** Paused with no line to say why. */
      unexplained?: boolean;
    };

type VoiceLine = {
  botId: string;
  end: Exclude<LiveVoiceEnd, "lost">;
  /** The service the voice opened with: its id in the voice catalog. */
  provider?: string;
};

const AWAY_READ_MS = 3_000;
const SILENT_KEY = "tangow:voice-silent";

function readSilent() {
  try {
    return window.localStorage.getItem(SILENT_KEY) === "1";
  } catch {
    return false;
  }
}

function keepSilent(silent: boolean) {
  try {
    if (silent) window.localStorage.setItem(SILENT_KEY, "1");
    else window.localStorage.removeItem(SILENT_KEY);
  } catch {
    // Ignore quota / private-mode failures; the choice then lasts until a reload.
  }
}

const questionOf = (card: PendingItem["card"] | undefined) =>
  card && speakable(card.questions?.map(({ question }) => question).join("\n") || card.text);

/** The bot's voice: readiness, voice mode, and reading replies aloud. */
export function useVoice({
  roster,
  snapshot,
  view,
  hidden,
  covered,
  away,
  afloat,
}: {
  roster: Roster;
  snapshot: ThreadState | null;
  view: ThreadView;
  /** Something the pill that shows the open microphone cannot sit above covers the page. */
  hidden: boolean;
  /** A dialog or a panel lies over the conversation: the pill moves above it. */
  covered: boolean;
  /** Another page of the shell stands in the conversation's place. */
  away: boolean;
  /** The window that shows the pill over another app, which the person looks at. */
  afloat: Window | null;
}) {
  const {
    active,
    activeBotId,
    bots,
    inGroup,
    spaces,
    manuallyUnread,
    markBotRead,
    markBotUnreadIfAway,
  } = roster;
  const [mode, setMode] = useState<VoiceMode>({ kind: "off" });
  const [turn, setTurn] = useState(QUIET_TURN);
  const [line, setLine] = useState<VoiceLine | null>(null);
  const session = useRef<ReturnType<typeof openLiveVoice> | null>(null);
  const [muted, setMuted] = useState(false);
  /** The bot writes what its voice says instead of playing it. Kept on this device. */
  const [silent, setSilent] = useState(readSilent);
  const [words, setWords] = useState<VoiceWords | null>(null);
  /** The voice's last words came in its open conversation, or have been on screen for the time it
      takes to read them. */
  const [read, setRead] = useState(false);
  const liveBot = mode.kind === "live" ? mode.bot : null;
  const voiceBot = botOf(spaces, liveBot?.id) ?? bots.find((bot) => bot.id === liveBot?.id);
  const detached = liveBot !== null && (away || covered || inGroup || active?.id !== liveBot.id);
  const unseen = detached || afloat !== null;
  const failure = line ? liveVoiceFailureOf(line.end) : undefined;
  const conversationShown = useRef(false);
  const focusOwed = useRef(false);
  // While rendering, so that the pill never travels to a header it would leave at once.
  if (failure && mode.kind === "live" && mode.phase === "paused" && !detached) {
    conversationShown.current = true;
    setMode({ kind: "off" });
  }
  const [card] = liveBot && unseen ? ownThreadCards(spaces, liveBot.id) : [];
  const waiting = detached && card !== undefined;
  /** Something came while the voice was opening, paused or silent: it never says it later. */
  const unheard = useRef(false);
  function markReadWhileOn(bot: SpaceBot | undefined) {
    if (!bot?.unread) unheard.current = false;
    else if (mode.kind !== "live" || mode.phase !== "on" || silent) unheard.current = true;
    else if (detached && !unheard.current && !manuallyUnread.current.has(bot.id))
      void markBotRead(bot.id, bot.spaceId).catch(() => undefined);
  }
  const markReadWhileOnRef = useRef(markReadWhileOn);
  markReadWhileOnRef.current = markReadWhileOn;
  const voiceThreadShown =
    snapshot !== null && !snapshot.groupId && snapshot.botId === (liveBot ?? active)?.id;
  const threadHeld = voiceThreadShown ? waitsOnSecret(snapshot, view) : null;
  const voiceReply = voiceThreadShown ? lastVoiceReply(snapshot.entries) : undefined;
  const threadEnd = voiceThreadShown ? (snapshot.entries.at(-1)?.seq ?? -1) : undefined;
  const threadEndRef = useRef(threadEnd);
  threadEndRef.current = threadEnd;
  /** Where the thread ended as this voice came on: it reports nothing asked of an earlier one. */
  const since = useRef<number>(undefined);
  if (mode.kind !== "live" || mode.phase !== "on") since.current = undefined;
  else since.current ??= threadEnd;
  // While the thread is out of reach, what it last said stands until a read says otherwise.
  const [heldAway, setHeldAway] = useState(false);
  const held = threadHeld ?? heldAway;
  const microphoneOpen = !muted && !held;
  const composerFocusRef = useRef<Pick<HTMLElement, "focus">>(null);
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  /** The latest refresh: an older answer that arrives after it is dropped. */
  const voiceStatusRefresh = useRef<Promise<VoiceStatus> | null>(null);
  const [readingStatus, setReadingStatus] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const autoSpoken = useRef<string | null>(null);
  const autoSpokenBotId = useRef<string | null>(null);

  useEffect(() => {
    void rpc.voice
      .status()
      .then(setVoiceStatus)
      .catch(() => undefined);
    const unsubSpeech = speaker.subscribe((state) => {
      setSpeakingMessageId(state.status === "idle" ? null : (state.messageId ?? null));
    });
    return () => {
      unsubSpeech();
    };
  }, []);

  const leaveSession = useCallback((next: VoiceMode) => {
    session.current?.close();
    session.current = null;
    setTurn(QUIET_TURN);
    setWords(null);
    setMode(next);
  }, []);
  const close = useCallback(() => leaveSession({ kind: "off" }), [leaveSession]);
  const pause = useCallback(
    (bot: VoiceBot, unexplained = true) =>
      leaveSession({ kind: "live", phase: "paused", bot, unexplained }),
    [leaveSession],
  );

  function openLive() {
    if (!active || hidden || away) return;
    open({ id: active.id, spaceId: active.spaceId });
  }

  function open(bot: VoiceBot) {
    const provider = voiceStatus?.liveProvider;
    dictation.stop("cancel");
    speaker.stop();
    setMuted(false);
    setLine(null);
    setMode({ kind: "live", phase: "opening", bot, resumed: mode.kind === "live" });
    let ended = false;
    const opened = openLiveVoice({
      botId: bot.id,
      spaceId: bot.spaceId,
      relays: voiceStatus?.relay,
      onReady: () => setMode({ kind: "live", phase: "on", bot }),
      onTurn: setTurn,
      onSaying: (text, repeats) =>
        setWords((said) => followVoiceWords(said, { text, repeats }, threadEndRef.current)),
      onEnd: (end) => {
        ended = true;
        // The provider may have changed elsewhere, and would refuse the same offer on every resume.
        if (end !== "blocked" && end !== "noMicrophone") void refreshVoiceStatus(true);
        if (end !== "lost") setLine({ botId: bot.id, end, provider });
        pause(bot, end === "lost");
      },
    });
    // A refused microphone can end the session before it is returned.
    if (!ended) session.current = opened;
  }

  useEffect(() => {
    if (mode.kind === "live") session.current?.setMicrophone(microphoneOpen);
  }, [mode, microphoneOpen]);

  useEffect(() => {
    if (mode.kind === "live") session.current?.setSilent(silent);
  }, [mode, silent]);

  const said = words?.text;
  useEffect(() => {
    const written = !unseen && !words?.repeats;
    setRead(written);
    if (!said || written) return;
    const view = afloat ?? window;
    const left = new AbortController();
    const timer = view.setTimeout(() => {
      const { document } = view;
      const focused = document.hasFocus() && document.activeElement?.closest("[data-voice-text]");
      if (!focused) return setRead(true);
      focused.addEventListener("focusout", () => setRead(true), { signal: left.signal });
    }, readingTime(said));
    return () => {
      view.clearTimeout(timer);
      left.abort();
    };
  }, [said]);

  const noticed = useRef<string>(undefined);
  useEffect(() => {
    // Withdrawn words are forgotten: the next reply may be the same.
    if (!said || !unseen || !silent) noticed.current = said;
    if (!liveBot || !said || said === noticed.current || words?.repeats) return;
    const { id, spaceId } = liveBot;
    const view = afloat ?? window;
    const timer = view.setTimeout(() => markBotUnreadIfAway(id, spaceId), WORDS_SETTLE_MS);
    return () => view.clearTimeout(timer);
  }, [said, unseen, silent]);

  const liveBotId = liveBot?.id;
  const messageSent = useCallback(
    (botId: string) => {
      setLine((shown) => (shown?.botId === botId ? null : shown));
      if (botId === liveBotId) setWords(null);
    },
    [liveBotId],
  );

  const dismissLine = useCallback(() => setLine(null), []);

  const levels = useCallback(() => session.current?.levels() ?? [], []);

  useEffect(() => close, [close]);

  const botGone = liveBot !== null && spaces.length > 0 && !voiceBot;
  useEffect(() => {
    if (botGone) close();
  }, [botGone, close]);

  useEffect(() => {
    if (threadHeld !== null) setHeldAway(threadHeld);
  }, [threadHeld]);

  useEffect(() => markReadWhileOnRef.current(voiceBot), [voiceBot?.unread, detached, mode]);

  // The roster's own poll stops in a hidden tab, where the voice goes on.
  const readAwayId = voiceThreadShown ? undefined : liveBot?.id;
  useEffect(() => {
    if (!readAwayId) return;
    let timer: number | undefined;
    let stopped = false;
    const read = async () => {
      const navigation = await rpc.spaces.list().catch(() => null);
      if (stopped) return;
      if (navigation) {
        setHeldAway(rosterWaitsOnSecret(navigation.spaces, readAwayId));
        markReadWhileOnRef.current(botOf(navigation.spaces, readAwayId));
      }
      timer = window.setTimeout(read, AWAY_READ_MS);
    };
    void read();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [readAwayId]);

  // `mode` runs it again for a voice opened just as the cover arrives.
  useEffect(() => {
    if (hidden && liveBot && session.current) pause(liveBot);
  }, [hidden, mode, pause]);

  useEffect(
    () =>
      desktopBridge()?.window.onHidden?.(() => {
        if (liveBot && session.current) pause(liveBot);
      }),
    [liveBot, pause],
  );

  // Once a voice is over, a focus it took goes to the composer, or back to what the person left
  // for a pill away from the conversation. A dialog holds it until it closes.
  useEffect(() => {
    if (mode.kind === "live") {
      focusOwed.current = true;
      return;
    }
    const lost = document.activeElement === document.body;
    if (!focusOwed.current || (covered && !lost)) return;
    focusOwed.current = false;
    if (!lost || hidden) return;
    if (!conversationShown.current && (wasPillPressed() || focusWhatPillTook() || away)) return;
    composerFocusRef.current?.focus();
  }, [mode.kind, covered]);
  useEffect(() => {
    conversationShown.current = mode.kind === "live" && !detached;
  }, [mode.kind, detached]);

  useEffect(() => {
    if (!active || !snapshot || snapshot.botId !== active.id) return;
    const lastBot = view.rows.findLast(
      (row): row is typeof row & { item: MessageItem } =>
        row.item.kind === "message" && row.item.role === "bot" && !row.item.voice,
    )?.item;
    if (autoSpokenBotId.current !== active.id) {
      autoSpokenBotId.current = active.id;
      autoSpoken.current = lastBot?.id ?? null;
      return;
    }
    if (mode.kind !== "off" || !active.autoSpeak) {
      autoSpoken.current = lastBot?.id ?? null;
      return;
    }
    if (isWorking(snapshot.run, view)) return;
    if (!lastBot || lastBot.id === autoSpoken.current) return;
    const text = speechFromBlocks(lastBot.blocks);
    if (!text) return;
    autoSpoken.current = lastBot.id;
    void speaker.speak(text, { botId: active.id, messageId: lastBot.id });
  }, [view, snapshot?.run, snapshot?.botId, active?.autoSpeak, active?.id, mode.kind]);

  const speakingMessageIdRef = useRef(speakingMessageId);
  speakingMessageIdRef.current = speakingMessageId;
  const speakMessage = useCallback((message: MessageItem) => {
    if (speakingMessageIdRef.current === message.id) {
      speaker.stop();
      return;
    }
    const text = speechFromBlocks(message.blocks);
    const id = botIdOf(message) ?? activeBotId.current;
    if (text && id) void speaker.speak(text, { botId: id, messageId: message.id });
  }, []);

  async function refreshVoiceStatus(keepOnFailure = false) {
    const refresh = rpc.voice.status();
    voiceStatusRefresh.current = refresh;
    setReadingStatus(true);
    const status = await refresh.catch(() => null);
    if (voiceStatusRefresh.current !== refresh) return;
    setReadingStatus(false);
    if (status || !keepOnFailure) setVoiceStatus(status);
  }

  const canOffer = Boolean(
    voiceStatus &&
      !inGroup &&
      active?.isOwner &&
      !active.isShared &&
      !hidden &&
      !away &&
      mode.kind === "off",
  );

  return {
    live:
      mode.kind === "live"
        ? {
            phase: mode.phase,
            resumed: mode.resumed,
            unexplained: mode.unexplained,
            bot: voiceBot,
            since: since.current,
            detached,
            waiting,
            failure,
            resume: () => open(mode.bot),
            microphone: held ? ("held" as const) : muted ? ("muted" as const) : ("open" as const),
            toggleMicrophone: () => {
              if (!held) setMuted(!muted);
            },
            silent,
            toggleSilent: () => {
              setSilent(!silent);
              keepSilent(!silent);
            },
            /** What the conversation writes of the voice, until it holds the same thing. */
            writes: silent && !detached ? unwrittenWords(words, voiceReply ?? null) : undefined,
            /** What the pill shows out of the conversation's sight: its words, then what it asks. */
            reads: silent && unseen ? (!read && said) || questionOf(card?.card) : undefined,
            thinking: turn.thinking && !silent,
            speaking: turn.speaking && !silent,
            levels,
            end: close,
          }
        : null,
    line: line && { ...line, here: !inGroup && active?.id === line.botId },
    messageSent,
    dismissLine,
    canOpenLive: canOffer && Boolean(voiceStatus?.live),
    needsService: canOffer && !voiceStatus?.live,
    openLive,
    composerFocusRef,
    voiceStatus,
    readingStatus,
    covered,
    refreshVoiceStatus,
    speakingMessageId,
    speakMessage,
  };
}

export type Voice = ReturnType<typeof useVoice>;

export type LiveVoice = NonNullable<Voice["live"]>;
