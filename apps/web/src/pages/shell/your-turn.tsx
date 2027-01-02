import { Trans, useLingui } from "@lingui/react/macro";
import type { YourTurnItem } from "@tangow/core";
import { askFormOf, withDraftEdits } from "@tangow/core";
import { motion } from "@tangow/ui-tokens";
import { BotAvatar } from "@tangow/ui-web";
import { ChevronRight, Inbox } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { CardEdits } from "../../components/AskCard";
import { AskCard } from "../../components/AskCard";
import { AskSettled } from "../../components/ask/AskSettled";
import { relativeTime } from "../../lib/relative-time";
import { rpc } from "../../lib/rpc";
import { useMediaQuery } from "../../lib/use-media-query";
import { threadJumpLocation } from "./layout";
import { ReplyCard } from "./your-turn-reply";

/** Your turn rides on the history entry, so Back returns to it and any other navigation leaves. */
export type YourTurnState = { yourTurn: true; peek?: string };

function yourTurnStateOf(state: unknown): YourTurnState | null {
  return state && typeof state === "object" && (state as YourTurnState).yourTurn === true
    ? (state as YourTurnState)
    : null;
}

/**
 * Your turn takes the conversation's place. On a wide screen a card's conversation opens beside
 * it; narrower, opening one leaves Your turn for the conversation.
 */
export function useYourTurnView({
  openSpaceChat,
}: {
  openSpaceChat: (spaceId: string, path: string, state?: YourTurnState) => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const wide = useMediaQuery("(min-width: 1024px)");
  const view = yourTurnStateOf(location.state);
  const here = `${location.pathname}${location.search}`;
  const show = useCallback(() => navigate(here, { state: { yourTurn: true } }), [navigate, here]);
  const hide = useCallback(() => navigate(here, { replace: true }), [navigate, here]);
  const closePeek = useCallback(
    () => navigate(here, { replace: true, state: { yourTurn: true } }),
    [navigate, here],
  );
  const openItem = useCallback(
    (item: YourTurnItem) => {
      const { pathname, search } = threadJumpLocation({
        botId: item.botId,
        groupId: item.groupId,
        messageId: item.entryId,
      });
      openSpaceChat(
        item.spaceId,
        `${pathname}${search ?? ""}`,
        wide ? { yourTurn: true, peek: item.entryId } : undefined,
      );
    },
    [wide, openSpaceChat],
  );
  return { open: Boolean(view), peek: view?.peek ?? null, show, hide, openItem, closePeek };
}

// How long the answered card shows its receipt before it folds away.
const RECEIPT_MS = 600;
// The fold's own transition, plus a frame of slack before the item is dropped.
const FOLD_MS = motion.arrive + 60;

/** As answered here: a card holds its answer, a question comes with the reply sent. */
type Leaving = { item: YourTurnItem; reply?: string; folding: boolean };
type CardItem = Extract<YourTurnItem, { card: unknown }>;

const targetOf = (item: YourTurnItem) =>
  item.groupId ? { groupId: item.groupId } : { botId: item.botId };

/**
 * The cards waiting on the person, answered where they are listed. An answered card keeps its
 * receipt a moment, then folds away and the next one rises into its place. A card answered
 * elsewhere, in its conversation for instance, folds away when the server stops listing it.
 */
export function YourTurnFeed({
  items,
  viewerUserId,
  showSpace,
  openEntryId,
  onOpen,
  onAnswered,
  onReconnect,
  className = "",
}: {
  items: YourTurnItem[];
  viewerUserId?: string;
  /** The person has more than one space: each card says which. */
  showSpace: boolean;
  /** The card whose conversation is open beside the queue. */
  openEntryId: string | null;
  onOpen: (item: YourTurnItem) => void;
  /** A card was answered here: refresh what waits, so the sidebar count follows. */
  onAnswered: () => void;
  /** A draft whose app is disconnected: open Integrations, as its conversation does. */
  onReconnect: () => void;
  className?: string;
}) {
  const [leaving, setLeaving] = useState<ReadonlyMap<string, Leaving>>(new Map());
  // Folded away but maybe still listed until the next poll.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const shown = useRef(items);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
    };
  }, []);
  const later = useCallback((ms: number, run: () => void) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      run();
    }, ms);
    timers.current.add(timer);
  }, []);

  const fold = useCallback(
    (item: YourTurnItem, reply?: string) => {
      setLeaving((current) => new Map(current).set(item.entryId, { item, reply, folding: true }));
      later(FOLD_MS, () => {
        setGone((current) => new Set(current).add(item.entryId));
        setLeaving((current) => {
          const next = new Map(current);
          next.delete(item.entryId);
          return next;
        });
      });
    },
    [later],
  );

  useEffect(() => {
    const listed = new Set(items.map((item) => item.entryId));
    for (const item of shown.current) {
      if (!listed.has(item.entryId) && !leaving.has(item.entryId) && !gone.has(item.entryId)) {
        fold(item);
      }
    }
    shown.current = items;
    // Forget what the server no longer lists, so the set stays small.
    setGone((current) => {
      const kept = [...current].filter((id) => listed.has(id));
      return kept.length === current.size ? current : new Set(kept);
    });
  }, [items, leaving, gone, fold]);

  const listedIds = new Set(items.map((item) => item.entryId));
  const visible = [
    ...items.filter((item) => !gone.has(item.entryId)),
    ...[...leaving.values()]
      .filter(({ item }) => !listedIds.has(item.entryId))
      .map(({ item }) => item),
  ].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const count = visible.filter((item) => !leaving.get(item.entryId)?.folding).length;

  function settle(item: YourTurnItem, reply?: string) {
    setLeaving((current) => new Map(current).set(item.entryId, { item, reply, folding: false }));
    later(RECEIPT_MS, () => fold(item, reply));
    onAnswered();
  }

  async function sendReply(item: YourTurnItem, text: string) {
    try {
      await rpc.threads.send(
        { ...targetOf(item), replyRequestId: item.entryId, text },
        { context: { spaceId: item.spaceId } },
      );
    } catch (error) {
      // It may have been answered or taken off elsewhere: refresh, and let the card say why.
      onAnswered();
      throw error;
    }
    settle(item, text);
  }

  async function remove(item: YourTurnItem) {
    await rpc.threads.dismissQuestion(
      { ...targetOf(item), entryId: item.entryId },
      { context: { spaceId: item.spaceId } },
    );
    fold(item);
    onAnswered();
  }

  async function answer(item: CardItem, text: string, edits?: CardEdits) {
    await rpc.threads.answer(
      {
        ...targetOf(item),
        runId: item.runId,
        messageId: item.entryId,
        answer: text,
        ...(edits ? { edits } : {}),
      },
      // The card's own space, whichever space the sidebar shows.
      { context: { spaceId: item.spaceId } },
    );
    // A question card settles itself once its answer resolves; other cards read the answer
    // from the block, and a draft shows what was sent.
    settle(
      askFormOf(item.card)
        ? item
        : {
            ...item,
            card: { ...withDraftEdits(item.card, edits), status: "answered", answer: text },
          },
    );
  }

  return (
    <section
      id="your-turn"
      data-testid="your-turn"
      aria-labelledby="your-turn-title"
      className={`rk-voice-room rk-scroll relative min-h-0 min-w-0 flex-1 overflow-y-auto ${className}`}
    >
      <div aria-hidden="true" className="app-drag absolute inset-x-0 top-0 h-header" />
      <div className="mx-auto flex min-h-full w-full max-w-thread flex-col px-4 pt-16 pb-28 md:px-6 md:pt-12 md:pb-16">
        <div aria-hidden="true" className="rk-voice-row shrink-0" />
        <h1
          id="your-turn-title"
          className="flex items-baseline gap-3 px-1 text-large-title text-foreground"
        >
          <Trans>Your turn</Trans>
          {count > 0 ? (
            <span
              key={count}
              data-testid="your-turn-count"
              className="animate-arrive text-muted-foreground tabular-nums"
            >
              {count}
            </span>
          ) : null}
        </h1>
        {visible.length === 0 ? (
          // As on iPhone: the tray and its line in the middle of the page, raised a little so
          // the short line does not float.
          <div className="flex flex-1 animate-arrive flex-col items-center justify-center gap-3 pb-30 text-muted-foreground">
            <Inbox size={32} strokeWidth={1.5} aria-hidden="true" />
            <p className="text-body">
              <Trans>Nothing on your plate.</Trans>
            </p>
          </div>
        ) : (
          <ul className="pt-6">
            {visible.map((item) => {
              const left = leaving.get(item.entryId);
              const shownItem = left?.item ?? item;
              return (
                <li
                  key={item.entryId}
                  data-testid="your-turn-item"
                  data-entry-id={item.entryId}
                  className={`grid transition-[grid-template-rows,opacity] duration-(--duration-arrive) ease-quiet ${
                    left?.folding ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]"
                  }`}
                >
                  <div className={`min-h-0 ${left?.folding ? "overflow-hidden" : ""}`}>
                    <div className="pb-6">
                      <YourTurnContext
                        item={item}
                        showSpace={showSpace}
                        onOpen={() => onOpen(item)}
                      />
                      <div
                        className={`${"request" in item ? "rounded-bubble" : "rounded-card"} ${
                          openEntryId === item.entryId ? "ring-selected ring-foreground" : ""
                        }`}
                      >
                        {!("request" in shownItem) ? (
                          <AskCard
                            block={shownItem.card}
                            canAnswer={!left?.folding}
                            viewerUserId={viewerUserId}
                            onAnswer={(text, edits) => answer(shownItem, text, edits)}
                            onReconnect={onReconnect}
                            messageId={item.entryId}
                            botId={item.botId}
                          />
                        ) : left?.reply ? (
                          <AskSettled
                            view={{
                              kind: "answered",
                              line: shownItem.request.question,
                              bubble: { kind: "single", value: { kind: "text", text: left.reply } },
                            }}
                            className="animate-in fade-in duration-(--duration-arrive)"
                          />
                        ) : (
                          <ReplyCard
                            request={shownItem.request}
                            disabled={Boolean(left)}
                            onSend={(text) => sendReply(item, text)}
                            onRemove={() => remove(item)}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

/** Who asked and where, above the card; it opens the conversation. */
function YourTurnContext({
  item,
  showSpace,
  onOpen,
}: {
  item: YourTurnItem;
  showSpace: boolean;
  onOpen: () => void;
}) {
  const { t, i18n } = useLingui();
  const where = item.groupName ? `${item.botName} · #${item.groupName}` : item.botName;
  return (
    <button
      type="button"
      data-testid="your-turn-open"
      onClick={onOpen}
      aria-label={t`Open the conversation with ${where}`}
      className="group mb-2 flex w-full min-w-0 items-center gap-2 px-1 text-start text-meta text-muted-foreground duration-(--duration-hover) ease-quiet hover:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <BotAvatar character={item.avatarCharacter} size={20} />
      <span dir="auto" className="min-w-0 truncate">
        <span className="text-foreground">{where}</span>
        {showSpace ? ` · ${item.spaceName}` : null}
      </span>
      <span className="ms-auto flex shrink-0 items-center gap-1 tabular-nums">
        {relativeTime(item.createdAt, i18n.locale || "en")}
        <ChevronRight className="size-3.5 rtl:-scale-x-100" aria-hidden />
      </span>
    </button>
  );
}
