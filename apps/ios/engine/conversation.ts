import type { InferContractRouterInputs, InferContractRouterOutputs } from "@orpc/contract";
import type { appContract, MessageBlock, ProductEvent, ThreadItem } from "@tangow/contracts";
import { CHOICE_DISMISSED_ANSWER_ID, isLinkPreviewCard } from "@tangow/contracts";
import type { ThreadRow, ThreadView } from "@tangow/core";
import {
  answersPendingQuestion,
  applyEntryEvent,
  botWordsOf,
  drawsNothing,
  failureSinceLabel,
  isAsideOnlyMessage,
  isRunTerminalEvent,
  isSecretAskBlock,
  isToolActivityBlock,
  isWorkingStatus,
  narrationSegments,
  projectThreadView,
  runFailureError,
  skillSourcesOf,
  threadEntriesOf,
  threadTimeMarkerLabel,
  withRefreshedEntries,
} from "@tangow/core";
import {
  linkHref,
  linkifyText,
  repairMarkdownTables,
  truncateMarkdownForRender,
} from "../../../packages/chat-ui/src/markdown.js";
import { unwrap, wire } from "./wire.js";

type Inputs = InferContractRouterInputs<typeof appContract>["threads"];
type Snapshot = InferContractRouterOutputs<typeof appContract>["threads"]["get"];
type Run = { id: string; botId?: string; status: string; error?: string | null };
type State = Omit<ReturnType<typeof threadEntriesOf<Snapshot>>, "run" | "activeRuns"> & {
  run: Run | null;
  activeRuns?: Run[];
};
type Row = {
  id: string;
  kind: "user" | "bot" | "line" | "divider" | "failure" | "unsupported";
  text: string;
  gap: number;
  marker?: string;
  /** The routine a report comes from. */
  title?: string;
  quote?: string;
  /** How many times a routine failed in a row, and since when. */
  count?: string;
  reactions: { emoji: string; count: number }[];
};

const LOCALE = "en-US";
const held = new Map<string, { state: State; order: string; rows: Map<string, string> }>();

export const read = (botId: string) => wire("threads/get", { botId } satisfies Inputs["get"]);
export const markRead = (botId: string) =>
  wire("threads/markRead", { botId } satisfies Inputs["markRead"]);
export const send = (botId: string, text: string, clientNonce: string) =>
  wire("threads/send", { botId, text, clientNonce } satisfies Inputs["send"]);
export const subscribe = (botId: string) =>
  wire("threads/subscribe", {
    botId,
    cursor: held.get(botId)?.state.cursor ?? -1,
  } satisfies Inputs["subscribe"]);

/** Takes a snapshot in: the first shows whole, a later one only what it changes. */
export function open(botId: string, raw: string) {
  const next: State = threadEntriesOf(unwrap<Snapshot>(raw));
  const before = held.get(botId);
  if (!before || before.state.threadId !== next.threadId) {
    held.set(botId, { state: next, order: "", rows: new Map() });
  } else if (next.cursor >= before.state.cursor) {
    before.state = withRefreshedEntries(before.state, next, false);
  } else {
    const { entries, olderCursor, cursor, layer, run, activeRuns } = before.state;
    before.state = { ...next, entries, olderCursor, cursor, layer, run, activeRuns };
  }
  return change(botId);
}

/** The address a link may open: web, mail and phone only. */
export const address = (link: string) => JSON.stringify(linkHref(link) ?? null);
/** Plain words cut around the web addresses in them. */
export const segments = (text: string) => JSON.stringify(linkifyText(text));

/** Takes the stream's frames in; one that is not an event of this conversation is skipped. */
export function events(botId: string, frames: string[]) {
  const thread = held.get(botId);
  if (!thread) throw Error("Unknown conversation");
  let words = false;
  let ended = false;
  for (const frame of frames) {
    const event = eventOf(frame);
    if (event?.threadId !== thread.state.threadId || event.seq <= thread.state.cursor) continue;
    thread.state = applyEntryEvent({ ...thread.state, ...runsAfter(thread.state, event) }, event);
    words ||= botWordsOf(event).length > 0;
    ended ||= isRunTerminalEvent(event);
  }
  return change(botId, words, ended);
}

function eventOf(frame: string): ProductEvent | undefined {
  try {
    const event = JSON.parse(frame)?.json;
    return typeof event?.seq === "number" && typeof event.type === "string" ? event : undefined;
  } catch {
    return undefined;
  }
}

/** The runs after an event, as the other clients follow them between two snapshots. */
function runsAfter(state: State, event: ProductEvent): Pick<State, "run" | "activeRuns"> {
  const { run } = state;
  const id = event.runId;
  if (id && event.type === "run.started") {
    const started = { id, botId: event.botId, status: "running" };
    return { run: started, activeRuns: [started] };
  }
  if (id && event.type === "computer.takeover.requested") {
    const waiting = { id, botId: event.botId, status: "waiting_takeover" };
    return { run: waiting, activeRuns: [waiting] };
  }
  if (run?.id !== id || !isRunTerminalEvent(event)) return state;
  const status = event.type.slice("run.".length);
  return { run: { ...run!, status, error: runFailureError(event) }, activeRuns: [] };
}

function change(botId: string, words = false, ended = false) {
  const thread = held.get(botId)!;
  const { run, activeRuns = run ? [run] : [], entries, layer } = thread.state;
  const view = projectThreadView(entries, {
    progress: layer,
    imageStacks: true,
    rendersNothing: (item) => drawsNothing(item, (blocks) => visible(blocks).length > 0),
  });
  const rows = rowsOf(view);
  const drawn = new Map(rows.map((row) => [row.id, JSON.stringify(row)]));
  const order = JSON.stringify([...drawn.keys()]);
  const changed = [...drawn].filter(([id, row]) => thread.rows.get(id) !== row);
  const sameOrder = order === thread.order;
  thread.rows = drawn;
  thread.order = order;
  const working = isWorkingStatus(run?.status) && run?.id !== view.waiting?.runId;
  const error =
    run?.status === "failed" && runFailureError({ type: "run.failed", payload: { ...run } });
  return `{"order":${sameOrder ? "null" : order},"rows":[${changed.map(([, row]) => row)}],${JSON.stringify(
    {
      working,
      typing: working && !view.rows.some(({ item }) => item.kind === "message" && isLive(item)),
      activity: view.activityLabel,
      answering: answersPendingQuestion(view, botId, activeRuns),
      status: run?.status,
      failure: error ? { run: run?.id, text: error } : undefined,
      words,
      ended,
    },
  ).slice(1)}`;
}

function isLive(item: Extract<ThreadItem, { kind: "message" }>) {
  return item.role === "bot" && item.live === true;
}

function visible(blocks: readonly MessageBlock[]) {
  return blocks.filter(
    (block) =>
      !isToolActivityBlock(block) &&
      !(block.kind === "choice" && block.answerId === CHOICE_DISMISSED_ANSWER_ID) &&
      block.kind !== "reasoning" &&
      block.kind !== "link_mention" &&
      !(block.kind === "link_preview" && !isLinkPreviewCard(block)) &&
      !((block.kind === "text" || block.kind === "progress") && !block.text.trim()),
  );
}

/** What a block says in words; the rest of it opens in Tangow, and all of a request for a secret. */
function wordsOf(block: MessageBlock): string {
  if (isSecretAskBlock(block)) return "";
  if (block.kind === "text" || block.kind === "progress" || block.kind === "ask") return block.text;
  return block.kind === "choice" ? block.question : "";
}

const drawnWhole = new Set<MessageBlock["kind"]>(["text", "progress", "skill_source"]);

type Part = Pick<Row, "kind" | "text"> & Partial<Row>;

function partsOf(row: ThreadRow, view: ThreadView): Part[] {
  const { item, routine } = row;
  switch (item.kind) {
    case "message": {
      const blocks = visible(item.blocks);
      if (isAsideOnlyMessage(blocks)) return blocks.map((block) => line(asideText(block)));
      const quote = item.role === "user" ? quoteOf(item, view) : undefined;
      const bubbles = narrationSegments(item.blocks, (block) =>
        visible([block]).length ? wordsOf(block) || undefined : undefined,
      ).flatMap((part) => (part.kind === "content" ? [part.blocks.join("\n")] : []));
      const parts: Part[] = bubbles.map((text, index) => ({
        kind: item.role,
        text: item.role === "bot" ? markdown(text) : text,
        quote: index === 0 ? quote : undefined,
      }));
      if (row.imageStack || blocks.some((block) => !drawnWhole.has(block.kind))) parts.push(notice);
      const skills = skillSourcesOf(blocks).map(({ name, change }) =>
        line(skillText(name, change)),
      );
      return [...parts, ...skills];
    }
    case "effect": {
      const text = item.card && wordsOf(item.card);
      return text ? [{ kind: "bot", text: markdown(text) }, notice] : [notice];
    }
    case "routine": {
      if (routine?.kind === "message")
        return [{ kind: "bot", text: markdown(routine.text), title: item.name }];
      if (routine?.kind !== "failures") return [];
      const { count, since } = routine;
      return [
        {
          kind: "failure",
          text: item.name,
          count:
            count > 1
              ? `${count} failures since ${failureSinceLabel(since, item.ts, LOCALE)}`
              : undefined,
        },
      ];
    }
    case "divider":
      return [{ kind: "divider", text: DIVIDERS[item.reason] }];
    case "handoff":
      return [line(asideText(item))];
    case "botMessage": {
      const intent = item.intent === "fyi" ? "FYI" : capitalized(item.intent);
      const verb = item.direction === "sent" ? "Messaged" : "Message from";
      return [line(`${verb} ${item.peer.name} · ${intent}`)];
    }
    case "note":
      if (item.type === "system.note") return [line(item.payload.text)];
      if (item.type === "memory.revised") return [line("Saved for the team")];
      if (item.type === "skill.learnt")
        return [line(skillText(item.payload.name, item.payload.change))];
      return [];
    default:
      return [];
  }
}

const notice: Part = { kind: "unsupported", text: "Open Tangow to see this" };
const DIVIDERS = {
  compaction: "Earlier messages summarized",
  rewind: "Message edited",
  clear: "Conversation cleared",
};
const line = (text: string): Part => ({ kind: "line", text });
const markdown = (text: string) => repairMarkdownTables(truncateMarkdownForRender(text, 60_000));
const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const skillText = (name: string, change: string) => `Skill ${change} · ${name}`;

function asideText(block: MessageBlock | Extract<ThreadItem, { kind: "handoff" }>) {
  if (block.kind === "handoff") return ["bot messaged bot", block.text].filter(Boolean).join(" · ");
  if (block.kind === "channel_message") return `${block.fromLabel}: ${block.text}`;
  return "text" in block ? (block.text ?? "") : "";
}

function quoteOf(
  { replyTo }: Extract<ThreadItem, { kind: "message"; role: "user" }>,
  view: ThreadView,
) {
  if (!replyTo) return undefined;
  if (replyTo.quote) return `“${replyTo.quote}”`;
  const target = view.rows.find((row) => row.item.id === view.rowOf.get(replyTo.entryId));
  if (target?.routine?.kind === "message") return target.routine.text;
  if (target?.item.kind !== "message") return undefined;
  return visible(target.item.blocks).map(wordsOf).filter(Boolean).join("\n") || undefined;
}

function rowsOf(view: ThreadView): Row[] {
  let aside = false;
  return view.rows.flatMap((row) => {
    const parts = partsOf(row, view);
    const isAside = parts.length > 0 && parts.every((part) => part.kind === "line");
    const joined = (aside && isAside) || row.chained;
    aside = isAside;
    return parts.map((part, index): Row => {
      const first = index === 0;
      const gap = row.marker ? 14 : joined ? 0 : row.firstOfGroup ? 14 : 3;
      return {
        ...part,
        id: first ? row.item.id : `${row.item.id}:${index}`,
        gap: first ? gap : 8,
        marker: first && row.marker ? markerText(row.marker) : undefined,
        reactions:
          index === parts.length - 1
            ? row.reactions.map(([emoji, count]) => ({ emoji, count }))
            : [],
      };
    });
  });
}

function markerText({ at, withTime }: NonNullable<ThreadRow["marker"]>) {
  const options = { locale: LOCALE, today: "Today", yesterday: "Yesterday", withTime };
  return threadTimeMarkerLabel(at, options);
}
