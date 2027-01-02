import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { LiveVoiceEvent, LiveVoiceSession } from "@tangow/adapter-kit";
import type { Actor, MessageBlock } from "@tangow/contracts";
import {
  ACTIVE_RUN_STATUSES,
  bareWords,
  draftSentTo,
  isSecretAskBlock,
  isSpokenChoice,
  isSpokenRefusal,
  liveVoiceReply,
  routineResultBlocks,
  speakable,
  spokenChoices,
  takesVoiceAnswer,
} from "@tangow/core";
import {
  conversationRunFilter,
  hiddenPeerRunIds,
  latestRunAsk,
  runMessages,
  sessionEntryFromRow,
  threadEventSeq,
} from "@tangow/db";
import { getLogger } from "@tangow/logging";
import type { RouterDeps, sendVoiceMessage } from "./router.js";
import type { writeVoiceExchange } from "./voice-exchange.js";
import { secretWaits } from "./voice-exchange.js";

type AskBlock = Extract<MessageBlock, { kind: "ask" }>;

const failure = "The bot could not finish. Details are in the thread.";
const waiting = "The bot is waiting for you on the screen.";
const inProgress = "That is in progress. The result will follow.";
const notPassedOn = "The request was not passed on.";
const withheld = "The message was not sent, because it may contain a secret.";
const EARLY_ANSWER_MS = 5_000;
const NEW_WORK_CHECK_MS = 500;
const MAX_HELD_CHARS = 20_000;
/** The voice says two or three words a second: this joins them, and a reader sees no wait. */
const SAYING_MS = 250;
/** Some four minutes of speech. The saved message holds the rest. */
const MAX_SAYING_CHARS = 4_000;

function bounded(text: string, end: string) {
  const detail = text.slice(0, 1500 - end.length - 2).trim();
  if (!detail) return end;
  return detail + (/[.!?]$/.test(detail) ? " " : ". ") + end;
}

function subject(card: AskBlock) {
  if (card.draft) {
    const { subject, app } = card.draft;
    const what = speakable(subject ?? "") || `the ${app.name} message`;
    // Cleaning an address would drop its underscores.
    return `Send ${what} to ${draftSentTo(card.draft)}`;
  }
  const target = card.routine?.name ?? card.channel?.name ?? card.spawnBot?.name;
  if (target) return speakable(`${card.text} ${target}`);
  return speakable(card.questions?.map((q) => q.question).join(" ") || card.text);
}

function choices(card: AskBlock) {
  const labels = spokenChoices(card);
  return labels.length ? `${labels.join(" or ")}.` : "";
}

function asked(card: AskBlock) {
  const options = choices(card);
  const text = subject(card);
  return options ? bounded(text, options) : liveVoiceReply([{ kind: "text", text }]);
}

function referral(card?: AskBlock) {
  if (!card) return waiting;
  if (isSecretAskBlock(card)) {
    const fields = { password: "password", otp: "verification code", api_key: "API key" };
    const field = card.purpose ? fields[card.purpose] : "secret";
    return bounded(
      speakable(card.credential ? "" : card.text),
      `Enter the ${field}${card.credential ? ` for ${card.credential.name}` : ""} on the screen.`,
    );
  }
  const action = card.draft || card.approvalEffectId ? "Approve" : "Answer";
  return bounded(subject(card), `${choices(card)} ${action} on the screen.`.trim());
}

type Card = {
  entryId: string;
  runId: string;
  block: AskBlock;
  beforePause?: string;
  said?: true;
  spokenTo?: true;
  heard?: string;
};
/** `via` is the request that announced the card. */
type Announced = Card & { via: Replies };
type Replies = {
  answer: (text: string, card?: Card) => Promise<void>;
  acknowledge: () => Promise<void>;
  /** Says a message before the answer. A relayed provider takes only one answer per call. */
  tell?: (text: string) => Promise<void>;
};
type Request = Replies & {
  arrival: number;
  messageSeq?: number;
  settled?: true;
  tookCard: boolean;
};
/** `answeredBy` is the message told last, until the run has more to do than end. */
type Tracked = { working: boolean; requests: Request[]; answeredBy?: string };

/**
 * `repeats` is also in the thread, in the bot's own words. Only the voice says a `notice`.
 * `secret` may hold one: it is never shown.
 */
type Mark = "alone" | "notice" | "repeats" | "secret";
/** After `over` words, the next ones start another turn. */
type Spoken = { text: string; mark: Mark; over?: true };

/** The request that hears about a run: the one that answered its last card, or the oldest. */
function listener(requests: Request[]) {
  const open = requests.filter((request) => !request.settled);
  return open.findLast((request) => request.tookCard) ?? open[0];
}

/**
 * The messages a run sent once it had read a lookup. One turn can both say "I am checking" and look
 * up, in any order, so the lookup's result must come before the call that sent the message. Finding
 * a tool or closing a question looks nothing up. A helper's answer is logged as `subagent`.
 */
async function informedMessages(prisma: RouterDeps["prisma"], runId: string) {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH entries AS (
      SELECT id, type, "createdAt" AS at, payload ->> 'name' AS name, payload ->> 'callId' AS call
      FROM session_entries WHERE "runId" = ${runId})
    SELECT message.id FROM entries message
    WHERE message.type = 'assistant.text' AND (
      SELECT max(at) FROM entries
      WHERE type = 'tool.call' AND name = 'message_user' AND at <= message.at
    ) > (
      SELECT min(result.at) FROM entries result JOIN entries lookup USING (call)
      WHERE result.type IN ('tool.result', 'subagent') AND lookup.type = 'tool.call'
        AND lookup.name NOT IN ('message_user', 'tool_search', 'resolve_question'))`;
  return new Set(rows.map((row) => row.id));
}

/** Whether a run has looked up anything that it had not read when it sent this message. */
async function worksAfter(prisma: RouterDeps["prisma"], runId: string, messageId: string) {
  const [row] = await prisma.$queryRaw<[{ works: boolean }]>`
    WITH entries AS MATERIALIZED (
      SELECT id, type, "createdAt" AS at, payload ->> 'name' AS name, payload ->> 'callId' AS call
      FROM session_entries WHERE "runId" = ${runId})
    SELECT EXISTS (
      SELECT 1 FROM entries lookup
      WHERE lookup.type = 'tool.call' AND lookup.name NOT IN ('message_user', 'resolve_question')
        AND NOT EXISTS (
        SELECT 1 FROM entries result
        WHERE result.type IN ('tool.result', 'subagent') AND result.call = lookup.call
          AND result.at <= (SELECT at FROM entries WHERE id = ${messageId}))) AS works`;
  return row.works;
}

export function voiceLoop(
  deps: RouterDeps,
  send: typeof sendVoiceMessage,
  write: typeof writeVoiceExchange,
) {
  const { prisma, events } = deps;
  return (
    actor: Actor,
    botId: string,
    threadId: string,
    signal: AbortSignal,
    failed: () => Promise<void>,
    onWorking: (working: boolean) => void,
    /** Gives the app all that the voice has said in its turn, or tells that it must wait. */
    onSaying: (text: string, repeats: boolean) => boolean,
    /** Tells the app that the voice says what comes of a run that the person asked aloud. */
    onReports: (runId: string) => void,
  ) => {
    const id = randomUUID();
    let permit = false;
    const runs = new Map<string, Tracked>();
    // An ended run takes no more requests but counts as work until its last answer is given.
    const watched = new Set<Tracked>();
    const reported = new Set<string>();
    let sending = false;
    let toldWorking = false;
    const requested = new Set<string>();
    /** How to mark the reply to a turn whose request needs no other write. */
    const saved = new Map<string, Mark>();
    let announced: Announced | undefined;
    /** Told messages whose voice turn has not ended: such a turn says no card. */
    let unsaid = 0;
    let settled: { turnId: string; text: string } | undefined;
    let arrivals = 0;
    const awaitingFinal = new Set<number>();
    /** `about` is the card announced when the sentence ended. */
    const held = new Map<string, { text: string; carries: boolean; about?: string }>();
    let dropped: string | undefined;
    /** The voice's reply while `held` waits to be saved with it. */
    let replying: string | undefined;
    let spoken: Spoken | undefined;
    let nextMark: Mark = "alone";
    let shown = { text: "", repeats: false };
    let showing: NodeJS.Timeout | undefined;
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(showing);
        void writeHeld(replying);
      },
      { once: true },
    );

    function show() {
      if (!signal.aborted && (spoken || shown.text))
        showing ??= setTimeout(() => void showNow(), SAYING_MS);
    }

    async function showNow() {
      const hides = !!spoken && spoken.mark !== "secret" && (await secretMayWait());
      showing = undefined;
      if (signal.aborted) return;
      if (spoken && hides) spoken.mark = "secret";
      const text = spoken && spoken.mark !== "secret" ? spoken.text.slice(0, MAX_SAYING_CHARS) : "";
      const repeats = !!text && spoken?.mark === "repeats";
      if (text === shown.text && repeats === shown.repeats) return;
      if (onSaying(text, repeats)) shown = { text, repeats };
      else show();
    }

    function say(text: string) {
      if (!text) spoken = undefined;
      else if (spoken && text.startsWith(spoken.text) && (!spoken.over || spoken.mark === "secret"))
        spoken.text = text;
      else {
        spoken = { text, mark: nextMark };
        if (nextMark === "notice") nextMark = "alone";
      }
      show();
    }

    /** A result must not reveal a secret just said aloud, nor hide a notice not yet spoken. */
    function markNext(mark: Mark) {
      if (nextMark === "secret" || (nextMark === "notice" && mark === "repeats")) return;
      nextMark = mark;
    }

    function markSpoken(mark: Mark) {
      markNext(mark);
      if (spoken && spoken.mark !== "secret") spoken.mark = mark;
      show();
    }

    function secretMayWait() {
      return secretWaits(prisma, threadId).catch((error) => {
        getLogger().error("live voice secret check", error);
        return true;
      });
    }

    function isWorking() {
      return sending || Array.from(watched).some((run) => run.working);
    }

    /** The app waits for the voice once it has the answer, not for the run's private end. */
    function tellWorking() {
      const working = sending || Array.from(watched).some((run) => run.working && !run.answeredBy);
      if (working === toldWorking) return;
      toldWorking = working;
      onWorking(working);
    }

    function report(runId: string) {
      if (reported.has(runId)) return;
      reported.add(runId);
      onReports(runId);
    }

    function track(runId: string, request: Request, beforePause?: string) {
      const current = runs.get(runId);
      if (current) {
        if (current.requests.includes(request)) return;
        current.requests.push(request);
        current.requests.sort((a, b) => a.arrival - b.arrival);
        current.answeredBy = undefined;
        const told = listener(current.requests);
        for (const other of current.requests) if (other !== told) other.acknowledge().catch(failed);
        return;
      }
      const tracked: Tracked = { working: true, requests: [request] };
      runs.set(runId, tracked);
      watched.add(tracked);
      void watch(runId, tracked, beforePause)
        .catch(failed)
        .finally(() => {
          watched.delete(tracked);
          tellWorking();
          if (runs.get(runId) === tracked) runs.delete(runId);
        });
    }

    async function routineResult(runId: string) {
      const row = await prisma.sessionEntry.findFirst({
        where: { runId, type: "routine.finished" },
      });
      const entry = row && sessionEntryFromRow(row);
      if (entry?.type !== "routine.finished") return "";
      return liveVoiceReply(routineResultBlocks(entry.payload));
    }

    async function watch(runId: string, tracked: Tracked, beforePause?: string) {
      const cursor = await threadEventSeq(prisma, threadId);
      let shown: string | undefined;
      let told: { id: string; to: Request[] } | undefined;
      // Merged messages share one id, which would hide those that follow the told one.
      const messages = (splitAtPersonMessages = !!told) =>
        runMessages(prisma, runId, { splitAtPersonMessages });
      let read = (await messages(true)).length;
      async function tellNew(tell: NonNullable<Replies["tell"]>) {
        const all = await messages(true);
        const fresh = all
          .slice(read)
          .filter((m) => m.midTurn && m.toPerson && m.blocks.every((b) => b.kind === "text"));
        read = all.length;
        if (!fresh.length) return;
        const informed = await informedMessages(prisma, runId);
        for (const { id, blocks } of fresh) {
          const text = informed.has(id) && liveVoiceReply(blocks);
          if (!text) continue;
          told = { id, to: [...tracked.requests] };
          tracked.answeredBy = id;
          await tell(text);
          tellWorking();
          void followNewWork(id).catch(failed);
        }
      }
      /** A tool call gives the thread no event, so this looks for one. */
      async function followNewWork(id: string) {
        for (;;) {
          await delay(NEW_WORK_CHECK_MS);
          if (signal.aborted || !watched.has(tracked) || tracked.answeredBy !== id) return;
          if (!(await worksAfter(prisma, runId, id))) continue;
          if (tracked.answeredBy === id) tracked.answeredBy = undefined;
          return tellWorking();
        }
      }
      async function refresh() {
        const run = await prisma.run.findUniqueOrThrow({
          where: { id: runId },
          select: { status: true, sourceMessage: { select: { seq: true } } },
        });
        if (signal.aborted) return true;
        // A run asked of an earlier voice may end on a later request that it never read: its own
        // result then goes unsaid.
        const source = run.sourceMessage?.seq;
        if (source !== undefined && tracked.requests.some((r) => r.messageSeq === source))
          report(runId);
        const request = listener(tracked.requests);
        if (!request) {
          runs.delete(runId);
          return true;
        }
        if (["completed", "failed", "cancelled"].includes(run.status)) {
          runs.delete(runId);
          // Steering this run left unread stays without a run while the person has others active.
          // The first to look reads it, so the request follows them all. Look for them first: if
          // they end meanwhile, the row names the continuation.
          const active = await prisma.run.findMany({
            where: {
              threadId,
              botId,
              userId: actor.userId,
              ...conversationRunFilter,
              status: { in: [...ACTIVE_RUN_STATUSES] },
            },
            select: { id: true },
          });
          const moved = await prisma.steeringMessage.findMany({
            where: {
              botId,
              OR: [{ runId: null }, { runId: { not: runId } }],
              message: {
                session: { threadId, kind: "thread" },
                seq: { in: tracked.requests.flatMap((r) => r.messageSeq ?? []) },
              },
            },
            select: {
              runId: true,
              run: { select: { trigger: true } },
              message: { select: { seq: true } },
            },
          });
          if (signal.aborted) return true;
          const staying: Request[] = [];
          for (const request of tracked.requests) {
            if (request.settled) continue;
            const row = moved.find((row) => row.message.seq === request.messageSeq);
            const next = row?.runId ? [{ id: row.runId }] : row ? active : [];
            // Its own source is the last message left unread, which may be a typed one.
            if (row?.runId && row.run?.trigger === "follow_up") report(row.runId);
            for (const { id } of next) track(id, request);
            if (!next.length) staying.push(request);
          }
          const original = listener(staying);
          if (!original) return true;
          for (const request of staying) {
            request.settled = true;
            if (request !== original) awaitingFinal.delete(request.arrival);
          }
          const { answer } = original;
          if (run.status !== "completed") {
            await answer(run.status === "cancelled" ? "The run was stopped." : failure);
            return true;
          }
          const all = await messages();
          const hidden = (await hiddenPeerRunIds(prisma, [runId])).has(runId);
          let text = "";
          for (const message of all.reverse()) {
            if (message.id === beforePause) break;
            if (message.id === told?.id && staying.every((r) => told?.to.includes(r))) return true;
            if ((message.midTurn || hidden) && !message.toPerson) continue;
            text = liveVoiceReply(message.blocks.filter((block) => block.kind !== "meta"));
            if (text) break;
          }
          if (!text) text = await routineResult(runId);
          await answer(text || "The result is in the thread.");
          return true;
        }
        tracked.working = run.status !== "waiting_input" && run.status !== "waiting_takeover";
        if (!tracked.working) tracked.answeredBy = undefined;
        tellWorking();
        if (tracked.working) {
          if (request.tell) await tellNew(request.tell);
          return false;
        }
        beforePause = (await messages()).at(-1)?.id;
        read = (await messages(true)).length;
        if (run.status === "waiting_takeover") {
          const event = await prisma.event.findFirst({
            where: { threadId, runId, type: "computer.takeover.requested" },
            orderBy: { seq: "desc" },
          });
          if (event && shown !== event.id) {
            shown = event.id;
            const payload = event.payload;
            const reason =
              payload &&
              typeof payload === "object" &&
              "reason" in payload &&
              typeof payload.reason === "string"
                ? payload.reason
                : "";
            await request.answer(bounded(speakable(reason), "Take over on the screen."));
          }
        } else {
          const card = await latestRunAsk(prisma, runId);
          const key = card?.entryId ?? "waiting";
          if (shown !== key) {
            shown = key;
            const question = card && takesVoiceAnswer(card.block) && asked(card.block);
            await request.answer(question || referral(card?.block), card && { ...card, runId });
          }
        }
        return false;
      }
      if (await refresh()) return;
      for await (const event of events.follow(threadId, cursor, signal)) {
        if (
          (event.type === "session.entry.appended" ||
            event.type === "computer.takeover.requested" ||
            event.type === "thread.ask" ||
            event.type === "run.completed" ||
            event.type === "run.failed" ||
            event.type === "run.cancelled") &&
          (await refresh())
        )
          return;
      }
    }

    async function writeHeld(reply?: string) {
      if (!held.size) return;
      const heard = [...held.values()].map(({ text }) => text).join("\n");
      held.clear();
      try {
        await write(deps, { botId, threadId, heard, reply });
      } catch (error) {
        getLogger().error("live voice exchange", error);
      }
    }

    async function hold(turnId: string, text: string) {
      const follows = [...held.values()].some(({ carries }) => carries);
      const carries = (awaitingFinal.size > 0 || follows) && !requested.has(turnId);
      const all = [...held].flatMap(([heldId, { text }]) => [heldId, text]).concat(turnId, text);
      const writing = all.join("\n").length > MAX_HELD_CHARS ? writeHeld() : undefined;
      held.set(turnId, { text, carries, about: announced?.entryId });
      await writing;
      // The card may close before the write, which would then keep a secret said aloud.
      if (!(await secretMayWait())) return;
      held.clear();
      markSpoken("secret");
      dropped = turnId;
    }

    /** Passes to the card the only sentence held, when the voice replied without a request. */
    async function settle(card?: Announced) {
      const [kept, another] = held;
      if (!permit || !card || !kept || another) return;
      const [turnId, words] = kept;
      const { text } = words;
      const { block, entryId, runId, beforePause, via } = card;
      const settles =
        block.draft || block.approvalEffectId
          ? card.spokenTo && card.heard === turnId && isSpokenRefusal(text)
          : words.about === entryId && isSpokenChoice(block, text);
      if (!settles || requested.has(turnId)) return;
      let sent: Awaited<ReturnType<typeof send>> | undefined;
      try {
        const run = await prisma.run.findUnique({ where: { id: runId }, select: { status: true } });
        const waits = run?.status === "waiting_input" && (await latestRunAsk(prisma, runId));
        // Without this check, the sentence would become a new message after an answer on the screen.
        if (!waits || waits.entryId !== entryId || signal.aborted) return;
        permit = false;
        held.clear();
        const clientNonce = `voice:${id}:turn:${turnId}`;
        sent = await send(deps, actor, { botId, text, clientNonce, answering: entryId });
      } catch (error) {
        getLogger().error("live voice card", error);
      }
      if (!sent || "waiting" in sent) return void held.set(turnId, words);
      requested.add(turnId);
      markSpoken("repeats");
      settled = { turnId, text };
      if (signal.aborted || !sent.runId) return;
      if ("refused" in sent || sent.tookCard) report(sent.runId);
      const messageSeq = "seq" in sent ? sent.seq : undefined;
      track(sent.runId, { ...via, arrival: arrivals++, messageSeq, tookCard: true }, beforePause);
      if ("refused" in sent) await via.answer(bounded(subject(block), "You refused it."));
    }

    async function accept(event: LiveVoiceEvent, session: LiveVoiceSession) {
      if (event.type === "speech") {
        permit = true;
        if (announced?.said) announced.spokenTo = true;
      }
      if (signal.aborted) return;
      if (event.type === "saying") return say(event.text);
      if (event.type === "speech") {
        nextMark = "alone";
        if (spoken?.over && spoken.mark !== "secret") say("");
      }
      if (event.type === "turn") {
        if (event.role === "voice") {
          const card = announced;
          await settle(card);
          if (unsaid) unsaid--;
          else if (card) card.said = true;
          if (spoken) spoken.over = true;
          // Words that reach the app after the reply they were saved as would show beside it.
          replying = event.text;
          if (held.size) await showNow();
          await writeHeld(replying);
          replying = undefined;
          // Nothing was written if a card waits for a secret by now.
          show();
        } else {
          const mark = saved.get(event.turnId);
          if (mark) markSpoken(mark);
          if (announced?.said && !requested.has(event.turnId)) announced.heard ??= event.turnId;
          if (!saved.has(event.turnId)) await hold(event.turnId, event.text);
        }
      }
      if (event.type !== "request") return;
      const { turnId, text } = event;
      if (turnId === settled?.turnId && bareWords(text) === bareWords(settled.text)) return;
      if (!permit) return getLogger().warn("live voice request without new speech");
      permit = false;
      const arrival = arrivals++;
      const first = !requested.has(event.turnId) && (announced?.heard ?? event.turnId);
      const card = announced?.said && first === event.turnId ? announced : undefined;
      const previous = announced;
      announced = undefined;
      requested.add(event.turnId);
      if (spoken) spoken.over = true;
      if (event.turnId === dropped) {
        nextMark = "secret";
        return session.answer(event.id, withheld);
      }
      // A relayed provider may stop calling until answered. Others would needlessly speak this.
      let unanswered = !!session.relay;
      if (session.relay) awaitingFinal.add(arrival);
      const answer = async (text: string, about?: Card, mark: Mark = "repeats") => {
        if (signal.aborted) return;
        markNext(mark);
        unanswered = false;
        awaitingFinal.delete(arrival);
        announced = about && { ...about, via: { answer, acknowledge, tell } };
        await session.answer(event.id, text);
      };
      const tell = session.relay
        ? undefined
        : async (text: string) => {
            if (signal.aborted) return;
            unsaid++;
            markNext("repeats");
            await session.answer(event.id, text);
          };
      const acknowledge = async () => {
        if (signal.aborted || !unanswered) return;
        unanswered = false;
        await session.answer(event.id, inProgress);
      };
      const tried = [...held].filter(([turnId, { carries }]) => carries || turnId === event.turnId);
      for (const [turnId] of tried) held.delete(turnId);
      const carried = tried.flatMap(([turnId, { text }]) => (turnId === event.turnId ? [] : text));
      await writeHeld();
      sending = true;
      tellWorking();
      let sent: Awaited<ReturnType<typeof send>> | undefined;
      try {
        sent = await send(deps, actor, {
          botId,
          text: [...carried, event.text].join("\n"),
          clientNonce: `voice:${id}:${event.id}`,
          answering: card?.entryId,
        });
      } catch (error) {
        getLogger().error("live voice send", error);
        const kept = !card && previous?.said ? previous : undefined;
        if (kept) kept.heard ??= event.turnId;
        return answer("The message was not sent.", kept, "notice");
      } finally {
        sending = false;
        if (sent && !("waiting" in sent)) saved.set(event.turnId, "repeats");
        else if (sent?.waiting === "secret") saved.set(event.turnId, "secret");
        else for (const [turnId, { text }] of tried) held.set(turnId, { text, carries: false });
        if (signal.aborted) await writeHeld();
      }
      if (signal.aborted) return;
      const { runId } = sent;
      if (!("waiting" in sent)) markSpoken("repeats");
      if ("refused" in sent) {
        report(sent.runId);
        track(
          sent.runId,
          { arrival, tookCard: true, answer, acknowledge, tell },
          card?.beforePause,
        );
        return answer(bounded(card ? subject(card.block) : "", "You refused it."));
      }
      if ("waiting" in sent) {
        const waits = await latestRunAsk(prisma, sent.runId);
        const beforePause = (await runMessages(prisma, sent.runId)).at(-1)?.id;
        const known = previous?.entryId === waits?.entryId ? previous : undefined;
        if (known?.said) known.heard ??= event.turnId;
        getLogger().info("live voice request refused by a waiting card", {
          card: sent.waiting,
          said: !!known?.said,
          afterAnotherSentence: !!known?.heard && known.heard !== event.turnId,
        });
        await answer(
          `${notPassedOn} ${referral(waits?.block)}`,
          waits && { ...known, ...waits, runId: sent.runId, beforePause },
          sent.waiting === "secret" ? "secret" : "notice",
        );
      } else if (runId) {
        const { seq: messageSeq, tookCard } = sent;
        if (tookCard) report(runId);
        const beforePause = tookCard
          ? (await runMessages(prisma, runId)).findLast(({ seq }) => seq < messageSeq)?.id
          : card?.beforePause;
        track(runId, { arrival, messageSeq, tookCard, answer, acknowledge, tell }, beforePause);
        if (!unanswered) return;
        const early = setTimeout(() => acknowledge().catch(failed), EARLY_ANSWER_MS);
        signal.addEventListener("abort", () => clearTimeout(early), { once: true });
      }
    }
    return {
      // Told once the event is handled: a message sent is work even before its run is followed.
      accept: (event: LiveVoiceEvent, session: LiveVoiceSession) =>
        accept(event, session).finally(tellWorking),
      isWorking,
    };
  };
}
