import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { ChatMarkdown, truncateMarkdownForRender } from "@tangow/chat-ui/web";
import type { RunActivityRow, RunStatus } from "@tangow/contracts";
import type { ActivityItem, RecapRead } from "@tangow/core";
import {
  ACTIVE_RUN_STATUSES,
  dayMarkers,
  foldActivity,
  isWorkingStatus,
  recapView,
  reduceActivity,
  runTitle,
  threadTimeMarkerLabel,
} from "@tangow/core";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Shimmer,
  Skeleton,
} from "@tangow/ui-web";
import {
  ArrowUpRight,
  CalendarPlus,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleX,
  Clock,
  Sparkles,
  Square,
  StopCircle,
  X,
} from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useReducer,
  useRef,
  useState,
} from "react";
import { useDebugMode } from "../../lib/debug-mode";
import { rpc } from "../../lib/rpc";
import type { BotCommands } from "../shell/bot-commands";
import { CouldNotLoad, LoadingRows } from "./page-kit";
import { useRoutineCopy } from "./routine-copy";

const ACTIVE: ReadonlySet<RunStatus> = new Set(ACTIVE_RUN_STATUSES);

/** How often the first page is read again while a run is still active. */
const ACTIVITY_REFRESH_MS = 10_000;

/**
 * A bot's activity, or one routine's runs, newest first, a page at a time. Reads again when a run
 * ends (`epoch`), when the window comes back into focus and every `ACTIVITY_REFRESH_MS` while a
 * shown run is active and the page is visible. With `allRuns`, every run of the bot.
 */
function useBotActivity(
  botId: string,
  routineId: string | undefined,
  allRuns: boolean,
  epoch: number,
) {
  const [read, dispatch] = useReducer(reduceActivity, { kind: "loading" });
  const readRef = useRef(read);
  readRef.current = read;
  // Each first-page read bumps the token, so an older answer, or an earlier page asked for before it, is dropped.
  const token = useRef(0);
  const loading = useRef(false);

  const load = useCallback(async () => {
    const mine = ++token.current;
    loading.current = true;
    try {
      const page = await rpc.bots.activity({ botId, routineId, allRuns: allRuns || undefined });
      if (mine === token.current) {
        dispatch({ type: "first", page });
      }
    } catch {
      if (mine === token.current) dispatch({ type: "first-failed" });
    } finally {
      if (mine === token.current) loading.current = false;
    }
  }, [botId, routineId, allRuns]);

  const showEarlier = useCallback(async () => {
    const current = readRef.current;
    if (current.kind !== "ready" || !current.next || current.earlier === "loading") return;
    const mine = token.current;
    const cursor = current.next;
    dispatch({ type: "earlier-started" });
    try {
      const page = await rpc.bots.activity({
        botId,
        routineId,
        allRuns: allRuns || undefined,
        cursor,
      });
      if (mine === token.current) dispatch({ type: "earlier", page });
    } catch {
      if (mine === token.current) dispatch({ type: "earlier-failed" });
    }
  }, [botId, routineId, allRuns]);

  const retry = useCallback(() => {
    dispatch({ type: "retry" });
    void load();
  }, [load]);

  useEffect(() => {
    void load();
  }, [load, epoch]);

  useEffect(() => {
    const refresh = () => void load();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [load]);

  const hasActive =
    read.kind === "ready" &&
    read.entries.some((entry) => entry.kind === "routine_run" && ACTIVE.has(entry.run.status));
  useEffect(() => {
    if (!hasActive) return;
    const timer = setInterval(() => {
      if (!document.hidden && !loading.current) void load();
    }, ACTIVITY_REFRESH_MS);
    return () => clearInterval(timer);
  }, [hasActive, load]);

  return { read, load, showEarlier, retry };
}

/** What a finished run left in its thread, read when its result opens. */
function useRunRecap(runId: string) {
  const [read, setRead] = useState<RecapRead>({ kind: "loading" });
  const load = useCallback(() => {
    setRead({ kind: "loading" });
    rpc.runs.recap({ runId }).then(
      (recap) => setRead({ kind: "ready", recap }),
      () => setRead({ kind: "failed" }),
    );
  }, [runId]);
  useEffect(load, [load]);
  return { read, retry: load };
}

/** On a routine's own page every line is that routine: lines lead with their time instead. */
const OneRoutine = createContext(false);

/** In debug mode a run line opens the run's whole log instead of its recap. */
const ViewRun = createContext<BotCommands["viewRun"] | null>(null);

type StateWord = "done" | "failed" | "cancelled" | "running" | "waiting";

/** Each run status as a symbol, a colour that only confirms it, and one word. */
const RUN_STATE: Record<
  RunStatus,
  { word: StateWord; Icon: ComponentType<{ className?: string }>; tone: string; filled: boolean }
> = {
  queued: { word: "waiting", Icon: Clock, tone: "text-muted-foreground", filled: false },
  leased: { word: "running", Icon: CircleDashed, tone: "text-muted-foreground", filled: false },
  running: { word: "running", Icon: CircleDashed, tone: "text-muted-foreground", filled: false },
  waiting_input: { word: "waiting", Icon: Clock, tone: "text-muted-foreground", filled: false },
  waiting_takeover: { word: "waiting", Icon: Clock, tone: "text-muted-foreground", filled: false },
  completed: { word: "done", Icon: CircleCheck, tone: "text-success", filled: true },
  failed: { word: "failed", Icon: CircleX, tone: "text-destructive", filled: true },
  cancelled: { word: "cancelled", Icon: StopCircle, tone: "text-muted-foreground", filled: false },
};

/** A background task a bot started itself: its report opens apart, with no chat to open. */
const isTask = (row: RunActivityRow) => row.trigger === "helper";

function itemKey(item: ActivityItem): string {
  switch (item.kind) {
    case "run":
      return item.row.runId;
    case "folded":
      // Its oldest run: a newer run of the routine joins on top without remounting it.
      return `folded-${item.runs.at(-1)?.runId}`;
    case "routine_created":
      return `routine-${item.routineId}`;
    case "bot_created":
      return `bot-${item.botId}`;
  }
}

/** Absent on an archived bot's page: its chat cannot be opened. */
type OpenRun = BotCommands["openRun"] | undefined;

type BotActivityProps = {
  botId: string;
  routineId?: string;
  commands: Pick<BotCommands, "activityEpoch" | "viewRun"> & { openRun?: OpenRun };
  onOpenRoutine?: (routineId: string) => void;
  onWriteInstructions?: () => void;
};

/**
 * The bot's routine runs, the routines it was given and its own creation, grouped by day; with
 * `routineId`, only that routine's runs. A finished run opens its result in a dialog, with a way into the chat
 * unless it is a background task; a routine's creation opens the routine. With `onWriteInstructions` (a bot with no instructions
 * yet) its creation offers to write them. In debug mode it lists every run of the bot, and a run
 * opens its whole log.
 */
export function BotActivity(props: BotActivityProps) {
  const debug = useDebugMode();
  // Pages read under one scope must not mix with the other's.
  return (
    <ViewRun.Provider value={debug ? props.commands.viewRun : null}>
      <ActivityList key={debug ? "all" : "routines"} allRuns={debug} {...props} />
    </ViewRun.Provider>
  );
}

function ActivityList({
  botId,
  routineId,
  allRuns,
  commands,
  onOpenRoutine,
  onWriteInstructions,
}: BotActivityProps & { allRuns: boolean }) {
  const { openRun } = commands;
  const { t, i18n } = useLingui();
  const { read, load, showEarlier, retry } = useBotActivity(
    botId,
    routineId,
    allRuns,
    commands.activityEpoch,
  );
  const stop = useCallback(
    async (runId: string) => {
      await rpc.runs.stop({ runId });
      await load();
    },
    [load],
  );
  const locale = i18n.locale || "en";

  if (read.kind === "loading") {
    return (
      <div className={DAY_CARD}>
        <LoadingRows />
      </div>
    );
  }
  if (read.kind === "failed") {
    return <CouldNotLoad onRetry={retry} className="py-10 text-center text-meta" />;
  }
  if (read.entries.length === 0) {
    return (
      <p className="py-10 text-center text-meta text-muted-foreground">{t`No activity yet`}</p>
    );
  }

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  // A routine's own page lists every run: folding would hide the history it is there to show.
  const days = dayMarkers(foldActivity(read.entries, { fold: !routineId }), timeZone);
  return (
    <OneRoutine.Provider value={Boolean(routineId)}>
      <div data-testid="bot-activity" className="flex flex-col">
        {days.map(({ day, at, items }) => (
          <section key={day ?? "now"} className="flex flex-col not-first:pt-3">
            <h3 className="mx-3.5 pb-1.5 text-label text-muted-foreground">
              {day
                ? threadTimeMarkerLabel(at, {
                    locale,
                    today: t`Today`,
                    yesterday: t`Yesterday`,
                    withTime: false,
                  })
                : t`In progress`}
            </h3>
            <div className={DAY_CARD}>
              {items.map((item) => (
                <ActivityLine
                  key={itemKey(item)}
                  item={item}
                  openRun={openRun}
                  onStop={stop}
                  onOpenRoutine={onOpenRoutine}
                  onWriteInstructions={onWriteInstructions}
                />
              ))}
            </div>
          </section>
        ))}
        {read.next ? (
          <Button
            variant="tertiary"
            size="capsule"
            className="ms-0.5 mt-2 self-start"
            disabled={read.earlier === "loading"}
            onClick={() => void showEarlier()}
          >
            {read.earlier === "failed" ? t`Could not load · Retry` : t`Show earlier`}
          </Button>
        ) : null}
      </div>
    </OneRoutine.Provider>
  );
}

function ActivityLine({
  item,
  openRun,
  onStop,
  onOpenRoutine,
  onWriteInstructions,
}: {
  item: ActivityItem;
  openRun: OpenRun;
  onStop: (runId: string) => Promise<void>;
  onOpenRoutine?: (routineId: string) => void;
  onWriteInstructions?: () => void;
}) {
  const { t } = useLingui();
  switch (item.kind) {
    case "run":
      return isTask(item.row) && ACTIVE.has(item.row.status) ? (
        <HelperLine row={item.row} onStop={onStop} />
      ) : (
        <RunLine row={item.row} openRun={openRun} />
      );
    case "folded":
      return <FoldedLine name={item.name} runs={item.runs} openRun={openRun} />;
    case "routine_created": {
      const by = item.byBotName;
      return (
        <CreationLine
          Icon={CalendarPlus}
          name={item.routineName}
          detail={by ? t`Routine created by ${by}` : t`Routine created`}
          at={item.createdAt}
          onOpen={onOpenRoutine && (() => onOpenRoutine(item.routineId))}
        />
      );
    }
    case "bot_created": {
      const name = item.botName;
      return (
        <CreationLine Icon={Sparkles} name={t`${name} created`} at={item.createdAt}>
          {onWriteInstructions ? (
            <Button
              variant="link"
              data-opens="instructions"
              className="h-auto self-start rounded-chip border-0 p-0 text-meta font-normal text-muted-foreground underline underline-offset-2 hover:text-foreground"
              onClick={onWriteInstructions}
            >
              {t`Write its first instructions`}
            </Button>
          ) : null}
        </CreationLine>
      );
    }
  }
}

function useRunWords() {
  const { t, i18n } = useLingui();
  const copy = useRoutineCopy();
  const locale = i18n.locale || "en";
  const words: Record<StateWord, string> = {
    done: t`Done`,
    failed: t`Failed`,
    cancelled: t`Cancelled`,
    running: t`Running`,
    waiting: t`Waiting`,
  };
  const time = (iso: string) =>
    new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  return {
    words,
    time,
    reason: copy.failureReason,
    title: { routine: t`Routine`, message: t`Message` },
  };
}

/** A filled symbol draws its mark in the day card's colour so it stays readable on the fill. */
const FILLED = "[&>path]:stroke-group";

/** One day of activity: a `group` card, as on iPhone. */
const DAY_CARD = "flex flex-col rounded-card bg-group px-3.5 py-1 shadow-group";

const STATIC_LINE = "flex min-h-11 w-full items-center gap-2.5 rounded-row px-2 -mx-2 text-start";
const LINE = `${STATIC_LINE} outline-none duration-(--duration-hover) ease-quiet hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50`;

/** Turns when the line expands in place, stays put when it opens something else. */
function Disclosure({ open }: { open?: boolean }) {
  return (
    <ChevronRight
      aria-hidden
      className={`size-3.5 shrink-0 text-muted-foreground transition-transform duration-(--duration-hover) ease-quiet motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
    />
  );
}

/**
 * A background task still running: nothing to open yet, so the row does nothing itself; a
 * sibling stop button ends this task only. Once it ends it is an ordinary run line.
 */
function HelperLine({
  row,
  onStop,
}: {
  row: RunActivityRow;
  onStop: (runId: string) => Promise<void>;
}) {
  const { t } = useLingui();
  const run = useRunWords();
  const [stopping, setStopping] = useState(false);
  const [failed, setFailed] = useState(false);
  const nameId = useId();
  const state = RUN_STATE[row.status];
  const name = runTitle(row, run.title);
  const time = run.time(row.createdAt);
  const since = t`Since ${time}`;
  return (
    <div data-testid="activity-helper" className={STATIC_LINE}>
      <state.Icon className={`size-4.5 shrink-0 ${state.tone}`} aria-hidden />
      <span className="flex min-w-0 flex-1 flex-col py-1.5">
        <span id={nameId} className="truncate text-row-name font-medium text-foreground" dir="auto">
          {name}
        </span>
        {failed ? (
          <span role="alert" className="text-meta text-destructive">
            {t`Failed to stop`}
          </span>
        ) : (
          <span className="text-meta text-muted-foreground">{since}</span>
        )}
      </span>
      <Button
        type="button"
        variant="roundIconSecondary"
        size="roundIconSm"
        aria-label={t`Stop`}
        aria-describedby={nameId}
        disabled={stopping}
        onClick={() => {
          setStopping(true);
          setFailed(false);
          onStop(row.runId)
            .catch(() => setFailed(true))
            .finally(() => setStopping(false));
        }}
      >
        <Square aria-hidden fill="currentColor" className="size-2.5" />
      </Button>
    </div>
  );
}

function RunLine({ row, openRun }: { row: RunActivityRow; openRun: OpenRun }) {
  const run = useRunWords();
  const viewRun = useContext(ViewRun);
  const oneRoutine = useContext(OneRoutine);
  const [reportOpen, setReportOpen] = useState(false);
  const state = RUN_STATE[row.status];
  const name = runTitle(row, run.title);
  const word = run.words[state.word];
  const reason = row.status === "failed" ? run.reason(row.failureKind) : null;
  const time = run.time(row.createdAt);
  const title = oneRoutine ? time : name;
  // A run the bot is still working on has nothing to read yet, except its log in debug mode; one
  // waiting on the person opens like a finished one, with the way into its chat.
  const inert = !viewRun && isWorkingStatus(row.status);
  const label = [title, reason, word, oneRoutine ? null : time].filter(Boolean).join(", ");
  const content = (
    <>
      <state.Icon
        className={`size-4.5 shrink-0 ${state.tone} ${state.filled ? FILLED : ""}`}
        {...(state.filled ? { fill: "currentColor" } : {})}
        aria-hidden
      />
      <span
        className="min-w-0 flex-1 truncate text-row-name font-medium text-foreground"
        dir="auto"
      >
        {title}
        {reason ? <span className="font-normal text-muted-foreground"> · {reason}</span> : null}
      </span>
      {oneRoutine ? null : (
        <span className="shrink-0 text-time tabular-nums text-muted-foreground">{time}</span>
      )}
      {state.word === "running" ? (
        <Shimmer className="shrink-0 text-label font-medium text-muted-foreground">{word}</Shimmer>
      ) : (
        <span
          className={`shrink-0 text-label font-medium ${
            state.word === "failed" ? "text-destructive" : "text-muted-foreground"
          }`}
        >
          {word}
        </span>
      )}
      {inert ? <span className="w-3.5 shrink-0" /> : <Disclosure />}
    </>
  );
  if (inert) {
    return (
      <div data-testid="activity-run" className={STATIC_LINE}>
        {content}
      </div>
    );
  }
  return (
    <div>
      <button
        type="button"
        aria-haspopup={viewRun ? undefined : "dialog"}
        aria-label={label}
        onClick={() => {
          if (viewRun) viewRun({ ...row, title: name });
          else setReportOpen(true);
        }}
        data-testid="activity-run"
        className={LINE}
      >
        {content}
      </button>
      {reportOpen ? (
        <RunReport
          row={row}
          title={name}
          description={[time, word, reason].filter(Boolean).join(" · ")}
          openRun={openRun}
          onClose={() => setReportOpen(false)}
        />
      ) : null}
    </div>
  );
}

/**
 * A finished run's whole result in its own dialog: the chat's markdown, scrolled, and for a run
 * that is not a background task the way into its chat. Reads the recap only while it is open.
 */
function RunReport({
  row,
  title,
  description,
  openRun,
  onClose,
}: {
  row: RunActivityRow;
  title: string;
  description: string;
  openRun: OpenRun;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const recap = useRunRecap(row.runId);
  const { body, opensChat, jumpTo } = recapView(recap.read, {
    failed: row.status === "failed",
    sourceMessageId: row.sourceMessageId,
  });
  const openChat =
    !isTask(row) && openRun && opensChat
      ? () => {
          onClose();
          openRun({ botId: row.botId, groupId: row.groupId, sourceMessageId: jumpTo });
        }
      : null;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        data-testid="run-report"
        showCloseButton={false}
        className="flex max-h-[85vh] w-[min(640px,94vw)] flex-col sm:max-w-none"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <DialogTitle className="truncate" dir="auto">
              {title}
            </DialogTitle>
            <DialogDescription className="text-meta text-muted-foreground">
              {description}
            </DialogDescription>
          </div>
          <DialogClose
            aria-label={t`Close`}
            render={<Button variant="ghost" size="icon-sm" className="-mt-1 -me-1" />}
          >
            <X />
          </DialogClose>
        </div>
        <div className="rk-scroll -mx-4 flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-2">
          {body.kind === "loading" ? (
            <div aria-busy className="flex w-full flex-col gap-2 py-1">
              <Skeleton className="h-3.5 w-4/5" />
              <Skeleton className="h-3.5 w-3/5" />
            </div>
          ) : body.kind === "failed" ? (
            <CouldNotLoad onRetry={recap.retry} className="text-meta" />
          ) : body.kind === "text" ? (
            <div dir="auto">
              <ChatMarkdown allowImages={false}>
                {truncateMarkdownForRender(body.text)}
              </ChatMarkdown>
            </div>
          ) : body.kind === "no_report" ? (
            <p className="text-meta text-muted-foreground">{t`No report`}</p>
          ) : null}
        </div>
        {openChat ? (
          <DialogFooter>
            <Button variant="outline" onClick={openChat}>
              <ArrowUpRight aria-hidden />
              {t`Open in chat`}
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function CreationLine({
  Icon,
  name,
  detail,
  at,
  onOpen,
  children,
}: {
  Icon: ComponentType<{ className?: string }>;
  name: string;
  detail?: string;
  at: string;
  onOpen?: () => void;
  /** A sub-line under the name, on a line that does not open anything itself. */
  children?: ReactNode;
}) {
  const run = useRunWords();
  const time = run.time(at);
  const Line = onOpen ? "button" : "div";
  return (
    <Line
      {...(onOpen
        ? {
            type: "button" as const,
            onClick: onOpen,
            "aria-label": [name, detail, time].filter(Boolean).join(", "),
          }
        : {})}
      data-testid="activity-created"
      className={onOpen ? LINE : STATIC_LINE}
    >
      <Icon className="size-4.5 shrink-0 text-muted-foreground" aria-hidden />
      {/* Wraps rather than cut: who made the routine is the end of the line. */}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-2.5">
        <span className="text-row-name font-medium text-foreground" dir="auto">
          {name}
          {detail ? <span className="font-normal text-muted-foreground"> · {detail}</span> : null}
        </span>
        {children}
      </span>
      <span className="shrink-0 text-time tabular-nums text-muted-foreground">{time}</span>
      <span className="w-3.5 shrink-0" />
    </Line>
  );
}

function FoldedLine({
  name,
  runs,
  openRun,
}: {
  name: string | null;
  runs: RunActivityRow[];
  openRun: OpenRun;
}) {
  const run = useRunWords();
  const [open, setOpen] = useState(false);
  const title = name ?? run.title.routine;
  const count = plural(runs.length, { one: "# run", other: "# runs" });
  const newest = runs[0];
  const time = newest ? run.time(newest.createdAt) : "";
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-label={[title, count, run.words.done, time].join(", ")}
        onClick={() => setOpen(!open)}
        className={LINE}
      >
        <CircleCheck
          className={`size-4.5 shrink-0 text-success ${FILLED}`}
          fill="currentColor"
          aria-hidden
        />
        <span
          className="min-w-0 flex-1 truncate text-row-name font-medium text-foreground"
          dir="auto"
        >
          {title} <span className="font-normal text-muted-foreground">· {count}</span>
        </span>
        <span className="shrink-0 text-time tabular-nums text-muted-foreground">{time}</span>
        <span className="shrink-0 text-label font-medium text-muted-foreground">
          {run.words.done}
        </span>
        <Disclosure open={open} />
      </button>
      {open ? (
        <div className="ms-7">
          {runs.map((row) => (
            <RunLine key={row.runId} row={row} openRun={openRun} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
