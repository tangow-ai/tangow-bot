// @vitest-environment jsdom
import type {
  BotActivityItem,
  BotActivityOutput,
  RunActivityRow,
  SessionEntry,
} from "@tangow/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  bots: { activity: vi.fn() },
  runs: { recap: vi.fn(), entries: vi.fn(), stop: vi.fn() },
}));
vi.mock("../../lib/rpc", () => ({ rpc: api }));
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) => String.raw(parts, ...values);
  return {
    useLingui: () => ({ t, i18n: { locale: "en" } }),
    Trans: ({ children }: { children: ReactNode }) => children,
  };
});
vi.mock("@lingui/core/macro", () => ({
  t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw(parts, ...values),
  plural: (count: number, forms: { one: string; other: string }) =>
    (count === 1 ? forms.one : forms.other).replace("#", String(count)),
}));

import { setDebugMode } from "../../lib/debug-mode";
import { BotActivity } from "./BotActivity";

const NOW = Date.UTC(2026, 9, 6, 12, 0);

function run(id: string, minutesAgo: number, extra: Partial<RunActivityRow> = {}): BotActivityItem {
  const at = new Date(NOW - minutesAgo * 60_000).toISOString();
  return {
    kind: "routine_run",
    run: {
      runId: id,
      botId: "bot-1",
      botName: "Scout",
      groupId: null,
      groupName: null,
      threadId: "thread-1",
      status: "completed",
      trigger: "routine",
      notificationsEnabled: false,
      promptSnippet: "",
      createdAt: at,
      updatedAt: at,
      routineId: "r-1",
      routineName: "Sweep",
      sourceMessageId: null,
      startedAt: at,
      completedAt: at,
      failureKind: null,
      ...extra,
    },
  };
}

function page(
  items: BotActivityItem[],
  next: BotActivityOutput["nextCursor"] = null,
): BotActivityOutput {
  return { items, nextCursor: next };
}

/** What a run's log says it did: its start, one search, and its end unless it is still going. */
function runLog(runId: string, { ended = true } = {}): { entries: SessionEntry[] } {
  const bodies = [
    {
      type: "run.started",
      payload: {
        trigger: { kind: "direct" },
        model: { provider: "anthropic", id: "claude-sonnet" },
        effort: "medium",
      },
    },
    { type: "tool.call", payload: { callId: "c1", name: "web_search", input: "flights" } },
    {
      type: "tool.result",
      payload: { callId: "c1", output: "3 results", isError: false, artifactIds: [] },
    },
    {
      type: "run.finished",
      payload: { status: "completed", usage: { inputTokens: 12, outputTokens: 3 } },
    },
  ];
  return {
    entries: (ended ? bodies : bodies.slice(0, 3)).map((body, seq) => ({
      ...body,
      id: `e-${seq}`,
      sessionId: "session-1",
      seq,
      parentId: seq === 0 ? null : `e-${seq - 1}`,
      ts: new Date(NOW + seq * 4_000).toISOString(),
      botId: "bot-1",
      runId,
    })) as SessionEntry[],
  };
}

let container: HTMLElement;
let root: Root;
const openRun = vi.fn();
const viewRun = vi.fn();
const openRoutine = vi.fn();

async function render(epoch = 0) {
  await act(async () =>
    root.render(
      <BotActivity
        botId="bot-1"
        commands={{ activityEpoch: epoch, openRun, viewRun }}
        onOpenRoutine={openRoutine}
      />,
    ),
  );
}

const lines = () =>
  [...container.querySelectorAll('[data-testid="activity-run"]')].map(
    (line) => line.getAttribute("aria-label") ?? line.textContent,
  );
const button = (text: string) =>
  [...container.querySelectorAll("button")].find((item) => item.textContent === text);
const report = () => document.querySelector<HTMLElement>('[data-testid="run-report"]');
const reportButton = (text: string) =>
  [...(report()?.querySelectorAll("button") ?? [])].find((item) => item.textContent === text);
const firstRun = () => container.querySelector<HTMLButtonElement>('[data-testid="activity-run"]')!;
const openFirstRun = () => act(async () => firstRun().click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  api.runs.recap.mockResolvedValue({ text: null, messageId: null });
  api.runs.entries.mockResolvedValue({ entries: [] });
});

afterEach(() => {
  act(() => root.unmount());
  setDebugMode(false);
  container.remove();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("appends the earlier page under the first, each entry once", async () => {
  const cursor = { createdAt: "2026-10-06T11:00:00.000Z", id: "run-2" };
  api.bots.activity
    .mockResolvedValueOnce(page([run("run-1", 10, { routineId: "r-2" }), run("run-2", 60)], cursor))
    .mockResolvedValueOnce(
      page([
        run("run-2", 60),
        run("run-3", 120, { status: "failed", failureKind: "missing_model" }),
      ]),
    );
  await render();
  expect(lines()).toHaveLength(2);

  await act(async () => button("Show earlier")?.click());

  expect(api.bots.activity.mock.calls).toEqual([
    [{ botId: "bot-1" }],
    [{ botId: "bot-1", cursor }],
  ]);
  expect(lines()).toHaveLength(3);
  expect(lines()[2]).toMatch(/^Sweep, No model connected, Failed, /);
  expect(button("Show earlier")).toBeUndefined();
});

it("reads the list again when a run ends", async () => {
  api.bots.activity
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([run("run-1", 1, { routineName: null, routineId: null })]));
  await render(0);
  expect(container.textContent).toContain("No activity yet");

  await render(1);

  expect(api.bots.activity).toHaveBeenCalledTimes(2);
  expect(lines()).toEqual([expect.stringMatching(/^Routine, Done, /)]);
});

it.each([null, "group-1"])(
  "opens a chat reply at the posted message, group %s",
  async (groupId) => {
    api.bots.activity.mockResolvedValueOnce(
      page([
        run("run-7", 5, {
          trigger: "user",
          routineId: null,
          routineName: null,
          promptSnippet: "Check invoices",
          groupId,
        }),
      ]),
    );
    api.runs.recap.mockResolvedValueOnce({ text: "**3 invoices** are late", messageId: "m-9" });
    await render();
    expect(firstRun().getAttribute("aria-haspopup")).toBe("dialog");
    expect(firstRun().hasAttribute("aria-expanded")).toBe(false);
    expect(api.runs.recap).not.toHaveBeenCalled();

    await openFirstRun();

    expect(api.runs.recap).toHaveBeenCalledWith({ runId: "run-7" });
    expect(document.querySelector('[data-slot="dialog-title"]')?.textContent).toBe(
      "Check invoices",
    );
    expect(report()?.textContent).toMatch(/\d.* · Done/);
    expect(report()?.querySelector("strong")?.textContent).toBe("3 invoices");
    expect(container.querySelector("strong")).toBeNull();
    expect(openRun).not.toHaveBeenCalled();

    await act(async () => reportButton("Open in chat")?.click());

    expect(openRun.mock.calls).toEqual([[{ botId: "bot-1", groupId, sourceMessageId: "m-9" }]]);
    expect(report()).toBeNull();
  },
);

it("says a failed run's reason in its subtitle and shows only what it wrote below", async () => {
  api.bots.activity.mockResolvedValueOnce(
    page([run("quiet", 5), run("broken", 10, { status: "failed", failureKind: "computer" })]),
  );
  api.runs.recap
    .mockResolvedValueOnce({ text: "Checked 3 of 5 folders.", messageId: "m-3" })
    .mockResolvedValueOnce({ text: null, messageId: null });
  await render();
  const [quiet, broken] = container.querySelectorAll<HTMLButtonElement>(
    '[data-testid="activity-run"]',
  );
  expect(broken?.textContent).toContain("Computer unavailable");

  await act(async () => broken!.click());
  expect(report()?.textContent).toMatch(/Failed · Computer unavailable/);
  expect(report()?.textContent).toContain("Checked 3 of 5 folders.");
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')
      ?.click(),
  );

  await act(async () => quiet!.click());
  expect(report()?.textContent).toContain("No report");
});

it("keeps Open in chat when the recap cannot be read, opening where the run began", async () => {
  api.bots.activity.mockResolvedValueOnce(
    page([
      run("broken", 10, { status: "failed", failureKind: "computer", sourceMessageId: "m-1" }),
    ]),
  );
  api.runs.recap.mockRejectedValueOnce(new Error("offline"));
  await render();
  await openFirstRun();
  expect(report()?.textContent).toContain("Could not load · Retry");

  await act(async () => reportButton("Open in chat")?.click());

  expect(openRun.mock.calls).toEqual([[{ botId: "bot-1", groupId: null, sourceMessageId: "m-1" }]]);
});

it("offers no way into the chat for an archived bot", async () => {
  api.bots.activity.mockResolvedValueOnce(page([run("run-1", 5)]));
  api.runs.recap.mockResolvedValueOnce({ text: "Inbox is clear.", messageId: "m-1" });
  await act(async () =>
    root.render(
      <BotActivity
        botId="bot-1"
        commands={{ activityEpoch: 0, viewRun }}
        onOpenRoutine={openRoutine}
      />,
    ),
  );

  await openFirstRun();

  expect(report()?.textContent).toContain("Inbox is clear.");
  expect(reportButton("Open in chat")).toBeUndefined();
});

it("folds a routine's successful runs in a row and keeps a failure on its own line", async () => {
  api.bots.activity.mockResolvedValueOnce(
    page([
      run("run-1", 10),
      run("run-2", 20),
      run("run-3", 30),
      run("run-4", 40, { status: "failed", failureKind: "missing_model" }),
    ]),
  );
  await render();

  const folded = container.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
  expect(folded.getAttribute("aria-label")).toMatch(/^Sweep, 3 runs, Done, /);
  expect(lines()).toEqual([expect.stringMatching(/^Sweep, No model connected, Failed, /)]);

  await act(async () => folded.click());

  expect(folded.getAttribute("aria-expanded")).toBe("true");
  expect(lines()).toHaveLength(4);
  api.runs.recap.mockResolvedValueOnce({ text: "Done.", messageId: "m-1" });

  await act(async () =>
    container.querySelectorAll<HTMLButtonElement>('[data-testid="activity-run"]')[1]!.click(),
  );

  expect(report()).not.toBeNull();
});

it("lists the routines the bot was given and its own creation, and opens a routine", async () => {
  api.bots.activity.mockResolvedValueOnce(
    page([
      {
        kind: "routine_created",
        routineId: "r-2",
        routineName: "Inbox sweep",
        createdAt: "2026-10-05T09:00:00.000Z",
        byBotName: "Scout",
      },
      {
        kind: "routine_created",
        routineId: "r-1",
        routineName: "Digest",
        createdAt: "2026-10-04T09:00:00.000Z",
        byBotName: null,
      },
      {
        kind: "bot_created",
        botId: "bot-1",
        botName: "Scout",
        createdAt: "2026-10-04T08:00:00.000Z",
      },
    ]),
  );
  await render();
  const created = [...container.querySelectorAll('[data-testid="activity-created"]')];
  expect(created.map((line) => line.textContent?.replace(/\d{1,2}:\d{2}.*$/, ""))).toEqual([
    "Inbox sweep · Routine created by Scout",
    "Digest · Routine created",
    "Scout created",
  ]);
  expect(created[2]?.tagName).toBe("DIV");

  await act(async () => (created[0] as HTMLButtonElement).click());

  expect(openRoutine.mock.calls).toEqual([["r-2"]]);
});

it("folds a run's model and tool calls above its result, each call opening what it did", async () => {
  api.bots.activity.mockResolvedValueOnce(page([run("run-1", 1)]));
  api.runs.recap.mockResolvedValueOnce({ text: "Inbox is clear.", messageId: "m-1" });
  api.runs.entries.mockResolvedValueOnce(runLog("run-1"));
  await render();
  await openFirstRun();

  expect(api.runs.entries).toHaveBeenCalledWith({ runId: "run-1" });
  expect(reportButton("anthropic/claude-sonnet · 12s · 1 step")).toBeDefined();
  expect(reportButton("web_search")).toBeUndefined();
  expect(report()?.textContent).toContain("Inbox is clear.");

  await act(async () => reportButton("anthropic/claude-sonnet · 12s · 1 step")?.click());
  expect(report()?.textContent).toContain("12 in · 3 out");
  await act(async () => reportButton("web_search")?.click());
  expect(document.querySelector('[data-testid="agent-steps-detail"]')?.textContent).toContain(
    "3 results",
  );
});

it("retries a run's details on their own when only they could not be read", async () => {
  api.bots.activity.mockResolvedValueOnce(page([run("run-1", 1)]));
  api.runs.recap.mockResolvedValueOnce({ text: "Inbox is clear.", messageId: "m-1" });
  api.runs.entries
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(runLog("run-1"));
  await render();
  await openFirstRun();
  expect(report()?.textContent).toContain("Inbox is clear.");

  await act(async () => reportButton("Retry")?.click());

  expect(report()?.textContent).toContain("anthropic/claude-sonnet");
  expect(api.runs.recap).toHaveBeenCalledTimes(1);
});

it("opens a running run on its details so far, and keeps it open with its result once it ends", async () => {
  api.bots.activity
    .mockResolvedValueOnce(page([run("run-1", 1, { status: "running", completedAt: null })]))
    .mockResolvedValueOnce(page([run("run-1", 1)]));
  api.runs.recap
    .mockResolvedValueOnce({ text: null, messageId: null })
    .mockResolvedValueOnce({ text: "Inbox is clear.", messageId: "m-1" });
  api.runs.entries
    .mockResolvedValueOnce(runLog("run-1", { ended: false }))
    .mockResolvedValueOnce(runLog("run-1"));
  await render(0);
  await openFirstRun();
  expect(report()?.textContent).toMatch(/Running.*anthropic\/claude-sonnet · 1 step/);
  expect(report()?.textContent).not.toContain("No report");

  await render(1);

  expect(lines()).toEqual([expect.stringMatching(/^Sweep, Done, /)]);
  expect(report()?.textContent).toMatch(/Done.*12s.*Inbox is clear\./);
  expect(reportButton("Open in chat")).toBeDefined();
});

it("follows a running run opened before its log began, then stops reading once it ends", async () => {
  vi.useFakeTimers();
  try {
    api.bots.activity.mockImplementation(async () =>
      page([run("run-1", 5, { status: "running", completedAt: null })]),
    );
    await render();
    await openFirstRun();
    expect(report()?.textContent).not.toContain("1 step");

    api.runs.entries.mockResolvedValue(runLog("run-1", { ended: false }));
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(report()?.textContent).toContain("1 step");

    api.runs.entries.mockRejectedValueOnce(new Error("offline"));
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(report()?.textContent).toContain("1 step");

    api.bots.activity.mockImplementation(async () => page([run("run-1", 5)]));
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    const reads = api.runs.entries.mock.calls.length;
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(api.runs.entries).toHaveBeenCalledTimes(reads);
  } finally {
    vi.useRealTimers();
  }
});

it("opens a run waiting on the person like a finished one, with the way into its chat", async () => {
  api.bots.activity.mockResolvedValueOnce(
    page([run("run-1", 1, { status: "waiting_input", completedAt: null })]),
  );
  api.runs.recap.mockResolvedValueOnce({ text: "Which inbox should I sweep?", messageId: "m-1" });
  await render();
  await openFirstRun();

  expect(report()?.textContent).toContain("Which inbox should I sweep?");
  await act(async () => reportButton("Open in chat")?.click());
  expect(openRun.mock.calls).toEqual([[{ botId: "bot-1", groupId: null, sourceMessageId: "m-1" }]]);
});

it("shows a run that ended as done once earlier pages are loaded, not running at the top", async () => {
  const cursor = { createdAt: "2026-10-06T11:00:00.000Z", id: "run-2" };
  api.bots.activity
    .mockResolvedValueOnce(
      page([run("live", 90, { status: "running", completedAt: null }), run("run-2", 60)], cursor),
    )
    .mockResolvedValueOnce(page([run("run-3", 120, { routineName: "Digest", routineId: "r-3" })]))
    .mockResolvedValueOnce(
      page(
        [run("run-1", 30, { routineName: "Inbox", routineId: "r-4" }), run("run-2", 60)],
        cursor,
      ),
    );
  await render(0);
  await act(async () => button("Show earlier")?.click());
  expect(lines()).toEqual([
    expect.stringMatching(/^Sweep, Running, /),
    expect.stringMatching(/^Sweep, Done, /),
    expect.stringMatching(/^Digest, Done, /),
  ]);

  await render(1);

  expect(lines()).toEqual([
    expect.stringMatching(/^Inbox, Done, /),
    expect.stringMatching(/^Sweep, Done, /),
  ]);
  expect(button("Show earlier")).toBeDefined();
});

it("offers a retry when the list cannot be read", async () => {
  api.bots.activity.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(page([]));
  await render();
  expect(container.textContent).toContain("Could not load · Retry");

  await act(async () => button("Retry")?.click());

  expect(container.textContent).toContain("No activity yet");
});

it("opens the whole chat run log in debug mode", async () => {
  setDebugMode(true);
  const chat = { trigger: "user" as const, routineId: null, routineName: null };
  api.bots.activity.mockResolvedValueOnce(
    page([run("run-1", 10, { ...chat, promptSnippet: "Compare flights to Copenhagen" })]),
  );
  await render();

  expect(api.bots.activity).toHaveBeenCalledWith({ botId: "bot-1" });
  expect(lines()).toEqual([expect.stringMatching(/^Compare flights to Copenhagen, Done, /)]);

  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-testid="activity-run"]')?.click(),
  );

  expect(viewRun).toHaveBeenCalledWith(
    expect.objectContaining({ runId: "run-1", title: "Compare flights to Copenhagen" }),
  );
  expect(api.runs.recap).not.toHaveBeenCalled();
  expect(report()).toBeNull();
});

it("in debug mode, a run still going also opens its log", async () => {
  setDebugMode(true);
  api.bots.activity.mockResolvedValueOnce(
    page([run("run-1", 10, { status: "running", completedAt: null })]),
  );
  await render();

  await openFirstRun();

  expect(viewRun).toHaveBeenCalledWith(expect.objectContaining({ runId: "run-1" }));
});

const task = (id: string, extra: Partial<RunActivityRow> = {}) =>
  run(id, 5, {
    trigger: "helper",
    routineId: null,
    routineName: null,
    helperName: "Lisbon flights",
    status: "running",
    completedAt: null,
    ...extra,
  });
const stopButton = () => container.querySelector<HTMLButtonElement>('button[aria-label="Stop"]');
const heading = () => container.querySelector("h3")?.textContent;

it("titles the active section In progress, only while something is running", async () => {
  api.bots.activity
    .mockResolvedValueOnce(page([task("t-1"), run("run-1", 60)]))
    .mockResolvedValueOnce(page([run("run-1", 60)]));
  await render(0);
  expect(heading()).toBe("In progress");

  await render(1);

  expect(container.textContent).not.toContain("In progress");
});

it("shows a background task with when it began and no row action, only a Stop that ends it", async () => {
  api.bots.activity
    .mockResolvedValueOnce(page([task("t-1")]))
    .mockResolvedValueOnce(page([task("t-1", { status: "cancelled" })]));
  let finish = () => {};
  api.runs.stop.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve({ ok: true, stopped: true });
    }),
  );
  await render();
  const row = container.querySelector('[data-testid="activity-helper"]')!;
  expect(row.textContent).toContain("Lisbon flights");
  expect(row.textContent).toMatch(/Since \d/);
  expect([...row.querySelectorAll("button")]).toEqual([stopButton()]);
  expect(row.querySelector("[aria-expanded]")).toBeNull();

  await act(async () => stopButton()!.click());

  expect(api.runs.stop).toHaveBeenCalledWith({ runId: "t-1" });
  expect(stopButton()!.disabled).toBe(true);
  expect(api.bots.activity).toHaveBeenCalledTimes(1);
  expect(api.runs.recap).not.toHaveBeenCalled();
  expect(openRun).not.toHaveBeenCalled();

  await act(async () => finish());

  expect(api.bots.activity).toHaveBeenCalledTimes(2);
  expect(stopButton()).toBeNull();
  expect(container.querySelector('[data-testid="activity-helper"]')).toBeNull();
  expect(lines()).toEqual([expect.stringMatching(/^Lisbon flights, Cancelled, /)]);
});

const openTask = openFirstRun;

it("opens a finished background task to its whole report in a dialog, not under the row", async () => {
  api.bots.activity.mockResolvedValueOnce(page([task("t-1", { status: "completed" })]));
  api.runs.recap.mockResolvedValueOnce({
    text: "## Flights\n\n**3 found**\n\n| Airline | Price |\n| --- | --- |\n| TAP | 80 |",
    messageId: null,
  });
  await render();

  await openTask();

  expect(api.runs.recap).toHaveBeenCalledWith({ runId: "t-1" });
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(document.querySelector('[data-slot="dialog-title"]')?.textContent).toBe("Lisbon flights");
  expect(dialog.textContent).toMatch(/\d.* · Done/);
  expect([...dialog.querySelectorAll("h1, h2, h3, h4")].map((h) => h.textContent)).toContain(
    "Flights",
  );
  expect(dialog.querySelector("strong")?.textContent).toBe("3 found");
  expect(dialog.querySelector("table")).not.toBeNull();
  expect(button("Open in chat")).toBeUndefined();
  expect(reportButton("Open in chat")).toBeUndefined();
});

it("closes a task's report with its close button", async () => {
  api.bots.activity.mockResolvedValueOnce(page([task("t-1", { status: "completed" })]));
  api.runs.recap.mockResolvedValueOnce({ text: "Found 3 flights", messageId: null });
  await render();
  await openTask();

  await act(async () =>
    document
      .querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')
      ?.click(),
  );

  expect(report()).toBeNull();
});

it("says No report in the dialog for a finished background task that wrote none", async () => {
  api.bots.activity.mockResolvedValueOnce(page([task("t-1", { status: "completed" })]));
  api.runs.recap.mockResolvedValueOnce({ text: null, messageId: null });
  await render();

  await openTask();

  expect(report()?.textContent).toContain("No report");
});

it("gives a failed task's reason under its title and retries a report that cannot be read", async () => {
  api.bots.activity.mockResolvedValueOnce(
    page([task("t-1", { status: "failed", failureKind: "provider" })]),
  );
  api.runs.recap
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ text: "Half done", messageId: null });
  await render();

  await openTask();

  expect(report()?.textContent).toContain("Failed · Model error");
  expect(report()?.textContent).toContain("Could not load");
  await act(async () =>
    [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
      .find((item) => item.textContent === "Retry")
      ?.click(),
  );
  expect(report()?.textContent).toContain("Half done");
});

it("reads the first page again every ten seconds while a task is active, and stops once none is", async () => {
  vi.useFakeTimers();
  try {
    api.bots.activity
      .mockResolvedValueOnce(page([task("t-1")]))
      .mockResolvedValueOnce(page([task("t-1")]))
      .mockResolvedValueOnce(page([task("t-1", { status: "completed" })]));
    await render();
    expect(api.bots.activity).toHaveBeenCalledTimes(1);

    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(api.bots.activity).toHaveBeenCalledTimes(2);
    expect(stopButton()).not.toBeNull();

    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(api.bots.activity).toHaveBeenCalledTimes(3);
    expect(stopButton()).toBeNull();

    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(api.bots.activity).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});

it("skips a refresh while the previous read is in flight and while the page is hidden", async () => {
  vi.useFakeTimers();
  try {
    let answer: (value: BotActivityOutput) => void = () => {};
    api.bots.activity.mockResolvedValueOnce(page([task("t-1")])).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await render();

    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(api.bots.activity).toHaveBeenCalledTimes(2);

    await act(async () => answer(page([task("t-1")])));
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(api.bots.activity).toHaveBeenCalledTimes(2);
  } finally {
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

it("never reads again by itself when nothing is active", async () => {
  vi.useFakeTimers();
  try {
    api.bots.activity.mockResolvedValue(page([run("run-1", 60)]));
    await render();
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(api.bots.activity).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the task and its failure through refreshes, and lets it be stopped again", async () => {
  vi.useFakeTimers();
  try {
    api.bots.activity.mockResolvedValue(page([task("t-1")]));
    api.runs.stop.mockRejectedValueOnce(new Error("offline"));
    await render();

    await act(async () => stopButton()!.click());
    await act(async () => vi.advanceTimersByTimeAsync(10_000));

    expect(api.bots.activity).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("Failed to stop");
    expect(stopButton()!.disabled).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("names which task each stop button ends", async () => {
  api.bots.activity.mockResolvedValueOnce(page([task("t-1")]));
  await render();

  const describedBy = stopButton()!.getAttribute("aria-describedby");
  expect(document.getElementById(describedBy!)?.textContent).toBe("Lisbon flights");
});
