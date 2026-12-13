import { Trans, useLingui } from "@lingui/react/macro";
import type { PendingItem, Space } from "@tangow/contracts";
import { askFormOf } from "@tangow/core";
import { motion } from "@tangow/ui-tokens";
import { BotAvatar } from "@tangow/ui-web";
import { ChevronLeft, ChevronRight, Mail } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { AskBlock, CardEdits } from "../../components/AskCard";
import { AskCard } from "../../components/AskCard";
import { relativeTime } from "../../lib/relative-time";
import { rpc } from "../../lib/rpc";
import { useMediaQuery } from "../../lib/use-media-query";
import { threadJumpLocation } from "./layout";

export type YourTurnItem = PendingItem & { spaceId: string; spaceName: string };

/** Every space's cards in one queue: the bot that has waited longest leads. */
export function yourTurnItems(spaces: readonly Space[]): YourTurnItem[] {
  return spaces
    .flatMap((space) =>
      space.pending.map((item) => ({ ...item, spaceId: space.id, spaceName: space.name })),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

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

type Leaving = { item: YourTurnItem; card: AskBlock; folding: boolean };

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
  onBack,
  onAnswered,
  chrome,
  className = "",
}: {
  items: YourTurnItem[];
  viewerUserId?: string;
  /** The person has more than one space: each card says which. */
  showSpace: boolean;
  /** The card whose conversation is open beside the queue. */
  openEntryId: string | null;
  onOpen: (item: YourTurnItem) => void;
  /** At phone width: back to the list of chats. */
  onBack: () => void;
  /** A card was answered here: refresh what waits, so the sidebar count follows. */
  onAnswered: () => void;
  /** The desktop window controls, when the sidebar that holds them is collapsed. */
  chrome?: ReactNode;
  className?: string;
}) {
  const { t } = useLingui();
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
    (item: YourTurnItem, card: AskBlock) => {
      setLeaving((current) => new Map(current).set(item.entryId, { item, card, folding: true }));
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
        fold(item, item.card);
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

  async function answer(item: YourTurnItem, text: string, edits?: CardEdits) {
    await rpc.threads.answer(
      {
        ...(item.groupId ? { groupId: item.groupId } : { botId: item.botId }),
        runId: item.runId,
        messageId: item.entryId,
        answer: text,
        ...(edits ? { edits } : {}),
      },
      // The card's own space, whichever space the sidebar shows.
      { context: { spaceId: item.spaceId } },
    );
    // A question card settles itself once its answer resolves; other cards read the answer
    // from the block.
    const card: AskBlock = askFormOf(item.card)
      ? item.card
      : { ...item.card, status: "answered", answer: text };
    setLeaving((current) => new Map(current).set(item.entryId, { item, card, folding: false }));
    later(RECEIPT_MS, () => fold(item, card));
    onAnswered();
  }

  return (
    <section
      data-testid="your-turn"
      aria-labelledby="your-turn-title"
      className={`rk-scroll relative min-h-0 min-w-0 flex-1 overflow-y-auto ${className}`}
    >
      <button
        type="button"
        aria-label={t`Back`}
        onClick={onBack}
        className="rk-glass-control rk-press-round app-no-drag absolute start-4 top-2.5 z-10 grid size-capsule place-items-center rounded-full text-foreground md:hidden"
      >
        <ChevronLeft size={20} strokeWidth={1.8} aria-hidden className="rtl:-scale-x-100" />
      </button>
      <div className="app-drag absolute inset-x-0 top-0 flex h-header items-center ps-3 md:ps-5.5">
        {chrome}
      </div>
      <div className="mx-auto w-full max-w-thread px-4 pt-16 pb-16 md:px-6 md:pt-12">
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
          <p className="animate-arrive px-1 pt-4 text-body text-muted-foreground">
            <Trans>Nothing is waiting on you.</Trans>
          </p>
        ) : (
          <ul className="pt-6">
            {visible.map((item) => {
              const left = leaving.get(item.entryId);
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
                      {item.card.draft ? (
                        <DraftRow
                          item={item}
                          open={openEntryId === item.entryId}
                          onOpen={() => onOpen(item)}
                        />
                      ) : (
                        <div
                          className={`rounded-card ${
                            openEntryId === item.entryId ? "ring-selected ring-foreground" : ""
                          }`}
                        >
                          <AskCard
                            block={left?.card ?? item.card}
                            canAnswer={!left?.folding}
                            viewerUserId={viewerUserId}
                            onAnswer={(text, edits) => answer(item, text, edits)}
                            messageId={item.entryId}
                            botId={item.botId}
                          />
                        </div>
                      )}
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
      className="group mb-2 flex w-full min-w-0 items-center gap-2 px-1 text-start text-meta text-muted-foreground"
    >
      <BotAvatar character={item.avatarCharacter} size={20} />
      <span dir="auto" className="min-w-0 truncate">
        <span className="text-foreground">{where}</span>
        {showSpace ? ` · ${item.spaceName}` : null}
      </span>
      <span className="ms-auto shrink-0 tabular-nums">
        {relativeTime(item.createdAt, i18n.locale || "en")}
      </span>
    </button>
  );
}

/** A mail or message draft is long: one line here, read and sent in its conversation. */
function DraftRow({
  item,
  open,
  onOpen,
}: {
  item: YourTurnItem;
  open: boolean;
  onOpen: () => void;
}) {
  const draft = item.card.draft;
  if (!draft) return null;
  const to = draft.recipients.find((recipient) => recipient.role === "to") ?? draft.recipients[0];
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`flex w-full flex-col gap-0.5 rounded-bubble bg-chat-bot px-4 py-3 text-start shadow-bubble ${
        open ? "ring-selected ring-foreground" : ""
      }`}
    >
      <span className="flex w-full min-w-0 items-center gap-2 text-body">
        <Mail size={16} aria-hidden className="shrink-0 text-muted-foreground" />
        <span dir="auto" className="shrink-0 font-semibold text-foreground">
          {to?.address}
        </span>
        {draft.subject ? (
          <span dir="auto" className="min-w-0 truncate text-muted-foreground">
            {draft.subject}
          </span>
        ) : null}
        <ChevronRight
          size={14}
          aria-hidden
          className="ms-auto shrink-0 text-foreground-subtle rtl:-scale-x-100"
        />
      </span>
      <span dir="auto" className="truncate ps-6 text-meta text-muted-foreground">
        {draft.body.replace(/\s+/g, " ")}
      </span>
    </button>
  );
}
