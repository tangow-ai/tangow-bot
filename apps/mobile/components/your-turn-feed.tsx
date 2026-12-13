import type { MessageBlock } from "@tangow/contracts";
import type { YourTurnItem } from "@tangow/core";
import { isSecretAskBlock } from "@tangow/core";
import { motion, radii } from "@tangow/ui-tokens";
import type { ReactElement, ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefreshControlProps } from "react-native";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import type { MobileSpace } from "../lib/api";
import { captureApiRequestContext, rpc } from "../lib/api";
import { mobileTokens, resolveMobileAppearance } from "../lib/appearance";
import { questionCardOf } from "../lib/ask-card";
import { CHAT_MOTION } from "../lib/chat-motion";
import type { CardEdits } from "../lib/draft-edit";
import { useI18n } from "../lib/i18n";
import { formatThreadTime } from "../lib/inbox";
import { native, useMobileTokens, useThemedStyles } from "../lib/native";
import { sharedWithMe } from "../lib/shared-bot";
import { shadowsForAppearance } from "../lib/theme";
import { nativeTextStyle } from "../lib/typography";
import { ApprovalCard } from "./approval-card";
import { BotAvatar } from "./bot-avatar";
import type { MessageActionProps } from "./message-actions-sheet";
import { NativeSymbol } from "./native-symbol";
import { QuestionCard } from "./question-card";
import { SecretAskBlock } from "./secret-ask-block";

type AskCard = Extract<MessageBlock, { kind: "ask" }>;
type Phase = "answered" | "folding" | "gone";
type Answered = { item: YourTurnItem; phase: Phase };

// A card here is not a message: long-pressing it opens no message actions.
const NO_ACTIONS: MessageActionProps = { onLongPress: () => {} };
// Once the card shows its receipt, a beat to read it before it folds away.
const READ_MS = 400;
const FOLD_EASING = Easing.bezier(0.32, 0.72, 0, 1);

/**
 * The cards waiting on the person, answered where they are listed, oldest first. An answered card
 * keeps its receipt a moment, then folds away and the next one rises into its place.
 */
export function YourTurnFeed({
  items,
  spaces,
  viewerUserId,
  refreshControl,
  header,
  topInset,
  bottomInset,
  empty,
  onOpen,
  onAnswered,
}: {
  items: YourTurnItem[];
  spaces: readonly MobileSpace[];
  viewerUserId?: string;
  refreshControl: ReactElement<RefreshControlProps>;
  /** The large title, which scrolls away with the cards. */
  header: ReactNode;
  /** The status bar's height, which the list runs under. */
  topInset: number;
  bottomInset: number;
  /** Shown when nothing waits. */
  empty: ReactElement | null;
  /** Opens the card's conversation on the card. */
  onOpen: (item: YourTurnItem) => void;
  /** A card was answered here: reload what waits. */
  onAnswered: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  // Cards answered here, kept with their receipt even once the server stops listing them, then
  // folding, then gone (and forgotten once the server stops listing them).
  const [done, setDone] = useState<ReadonlyMap<string, Answered>>(new Map());
  const setPhase = useCallback((item: YourTurnItem, phase: Phase) => {
    setDone((current) => new Map(current).set(item.entryId, { item, phase }));
  }, []);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const ids = new Set(items.map((item) => item.entryId));
    setDone((current) => {
      const kept = [...current].filter(([id, { phase }]) => phase !== "gone" || ids.has(id));
      return kept.length === current.size ? current : new Map(kept);
    });
  }, [items]);

  const visible = useMemo(() => {
    const listed = new Set(items.map((item) => item.entryId));
    const shown = items.flatMap((item) => {
      const entry = done.get(item.entryId);
      if (entry?.phase === "gone") return [];
      return [entry?.item ?? item];
    });
    const unlisted = [...done.values()]
      .filter(({ item, phase }) => phase !== "gone" && !listed.has(item.entryId))
      .map(({ item }) => item);
    if (unlisted.length === 0) return shown;
    return [...shown, ...unlisted].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [items, done]);

  async function answer(item: YourTurnItem, question: boolean, text: string, edits?: CardEdits) {
    // The card's own space, whichever space is selected.
    const requestContext = await captureApiRequestContext(item.spaceId);
    await rpc(
      "threads/answer",
      {
        ...(item.groupId ? { groupId: item.groupId } : { botId: item.botId }),
        runId: item.runId,
        messageId: item.entryId,
        answer: text,
        ...(edits ? { edits } : {}),
      },
      { requestContext },
    );
    // A question card settles itself once its answer resolves, its answer flying into a bubble;
    // other cards read the answer from the block. A secret is never kept: its card says "Saved".
    const answered = question
      ? item
      : {
          ...item,
          card: {
            ...item.card,
            status: "answered" as const,
            ...(isSecretAskBlock(item.card) ? {} : { answer: text }),
          },
        };
    setPhase(answered, "answered");
    const settle = question ? motion.fill + motion.flight : CHAT_MOTION.decisionCollapseMs;
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      setPhase(answered, "folding");
    }, settle + READ_MS);
    timers.current.add(timer);
    onAnswered();
  }

  const showSpace = spaces.length > 1;
  return (
    <ScrollView
      refreshControl={refreshControl}
      indicatorStyle={resolveMobileAppearance() === "dark" ? "white" : "black"}
      contentContainerStyle={[styles.list, { paddingTop: topInset, paddingBottom: bottomInset }]}
      scrollIndicatorInsets={{ top: topInset }}
      // iOS would add the safe area on top, which `topInset` already holds.
      automaticallyAdjustsScrollIndicatorInsets={false}
    >
      {header}
      {visible.length === 0
        ? empty
        : visible.map((item) => {
            const question = questionCardOf([item.card as AskCard]);
            const folding = done.get(item.entryId)?.phase === "folding";
            return (
              <FoldRow
                key={item.entryId}
                follow={!question}
                folding={folding}
                onFolded={() => setPhase(item, "gone")}
              >
                <ItemContext item={item} showSpace={showSpace} onOpen={() => onOpen(item)} />
                {item.card.draft ? (
                  <DraftRow item={item} onOpen={() => onOpen(item)} />
                ) : (
                  <ItemCard
                    item={item}
                    question={question}
                    spaces={spaces}
                    canAnswer={!folding}
                    viewerUserId={viewerUserId}
                    onAnswer={(text, edits) => answer(item, Boolean(question), text, edits)}
                  />
                )}
              </FoldRow>
            );
          })}
    </ScrollView>
  );
}

/**
 * Holds its height and eases it to each new layout, so when a card settles the rows below move with
 * it instead of jumping. A question card animates its own height frame by frame: its row only
 * measures. Folding takes the height and the opacity to nothing, and the next card rises.
 */
function FoldRow({
  follow,
  folding,
  onFolded,
  children,
}: {
  follow: boolean;
  folding: boolean;
  onFolded: () => void;
  children: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  const height = useSharedValue(0);
  const bound = useSharedValue(false);
  const progress = useSharedValue(1);
  const target = useRef(0);
  // The latest callback, so a re-render while folding does not restart the fold.
  const folded = useRef(onFolded);
  folded.current = onFolded;
  const finish = useCallback(() => folded.current(), []);
  useEffect(() => {
    if (!folding) return;
    bound.value = true;
    progress.value = withTiming(0, { duration: motion.arrive, easing: FOLD_EASING }, (finished) => {
      if (finished) runOnJS(finish)();
    });
  }, [folding, bound, progress, finish]);
  const style = useAnimatedStyle(() =>
    bound.value
      ? { height: height.value * progress.value, opacity: progress.value, overflow: "hidden" }
      : {},
  );
  return (
    <Animated.View style={style}>
      <View
        style={styles.item}
        onLayout={(event) => {
          const next = event.nativeEvent.layout.height;
          if (folding || next === target.current) return;
          const first = target.current === 0;
          target.current = next;
          if (!follow || first) {
            height.value = next;
            if (follow) bound.value = true;
          } else height.value = withTiming(next, { duration: CHAT_MOTION.decisionCollapseMs });
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
}

/** Who asked and where, above the card; it opens the conversation. */
function ItemContext({
  item,
  showSpace,
  onOpen,
}: {
  item: YourTurnItem;
  showSpace: boolean;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);
  const where = item.groupName ? `${item.botName} · #${item.groupName}` : item.botName;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("Open the conversation with {name}", { name: where })}
      onPress={onOpen}
      hitSlop={{ top: 8, bottom: 4 }}
      style={({ pressed }) => [styles.context, pressed ? styles.pressed : undefined]}
    >
      <BotAvatar character={item.avatarCharacter} size={20} />
      {/* A long name gives way before the space it lives in. */}
      <Text numberOfLines={1} style={styles.contextName}>
        {where}
      </Text>
      {showSpace ? (
        <Text numberOfLines={1} style={styles.contextSpace}>
          · {item.spaceName}
        </Text>
      ) : null}
      <Text style={styles.contextTime}>{formatThreadTime(item.createdAt)}</Text>
    </Pressable>
  );
}

/** The card itself, as its conversation shows it. */
function ItemCard({
  item,
  question,
  spaces,
  canAnswer,
  viewerUserId,
  onAnswer,
}: {
  item: YourTurnItem;
  question: ReturnType<typeof questionCardOf>;
  spaces: readonly MobileSpace[];
  canAnswer: boolean;
  viewerUserId?: string;
  onAnswer: (answer: string, edits?: CardEdits) => Promise<void>;
}) {
  const card = item.card as AskCard;
  if (question) {
    return (
      <QuestionCard
        block={question.block}
        form={question.form}
        messageId={item.entryId}
        canAnswer={canAnswer}
        onAnswer={(answer) => onAnswer(answer)}
        questionProps={NO_ACTIONS}
      />
    );
  }
  if (isSecretAskBlock(card)) {
    return (
      <SecretAskBlock
        ask={card}
        actionProps={NO_ACTIONS}
        canAnswer={canAnswer}
        onAnswer={(answer) => onAnswer(answer)}
      />
    );
  }
  // As in its conversation: a shared bot's routine screens are its owner's.
  const bot = spaces
    .find((space) => space.id === item.spaceId)
    ?.bots.find((candidate) => candidate.id === item.botId);
  return (
    <ApprovalCard
      threadKey={item.groupId ?? item.botId}
      block={card}
      cardId={item.entryId}
      cardBotId={item.botId}
      routineLinks={item.groupId ? true : !sharedWithMe(bot)}
      canAnswer={canAnswer}
      viewerUserId={viewerUserId}
      actionProps={NO_ACTIONS}
      onAnswer={onAnswer}
    />
  );
}

/** A mail or message draft is long: one line here, read and sent in its conversation. */
function DraftRow({ item, onOpen }: { item: YourTurnItem; onOpen: () => void }) {
  const styles = useThemedStyles(createStyles);
  const tokens = useMobileTokens();
  const draft = item.card.draft;
  if (!draft) return null;
  const to = draft.recipients.find((recipient) => recipient.role === "to") ?? draft.recipients[0];
  const body = draft.body.replace(/\s+/g, " ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[to?.address, draft.subject, body].filter(Boolean).join(", ")}
      onPress={onOpen}
      style={({ pressed }) => [styles.draft, pressed ? styles.pressed : undefined]}
    >
      <View style={styles.draftLine}>
        <NativeSymbol
          ios="envelope"
          android="mail-outline"
          size={15}
          color={tokens.mutedForeground}
        />
        <Text numberOfLines={1} style={styles.draftTo}>
          {to?.address}
        </Text>
        <NativeSymbol
          ios="chevron.right"
          android="chevron-forward"
          size={12}
          color={tokens.mutedForeground}
        />
      </View>
      <Text numberOfLines={2} style={styles.draftBody}>
        {draft.subject ? <Text style={styles.draftSubject}>{draft.subject} </Text> : null}
        {body}
      </Text>
    </Pressable>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  const shadows = shadowsForAppearance(resolveMobileAppearance());
  return StyleSheet.create({
    list: { flexGrow: 1 },
    item: { paddingHorizontal: 16, paddingBottom: 24 },
    pressed: { opacity: 0.55 },
    context: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingBottom: 8,
    },
    contextName: { flexShrink: 1, color: native.label, ...nativeTextStyle("meta") },
    contextSpace: {
      flexShrink: 0,
      maxWidth: "40%",
      marginStart: -4,
      color: native.secondaryLabel,
      ...nativeTextStyle("meta"),
    },
    contextTime: {
      marginStart: "auto",
      color: native.secondaryLabel,
      fontVariant: ["tabular-nums"],
      ...nativeTextStyle("meta"),
    },
    // The settled card's paper: a draft reads as the bot's message it is.
    draft: {
      gap: 2,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: radii.bubble,
      backgroundColor: tokens.chatBot,
      boxShadow: shadows.settled,
    },
    draftLine: { flexDirection: "row", alignItems: "center", gap: 8 },
    draftTo: {
      flex: 1,
      color: tokens.foreground,
      ...nativeTextStyle("body", { weight: 600 }),
    },
    draftSubject: { color: tokens.foreground },
    draftBody: {
      paddingStart: 23,
      color: tokens.mutedForeground,
      ...nativeTextStyle("meta"),
    },
  });
}
