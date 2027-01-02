// @vitest-environment jsdom

import { ORPCError } from "@orpc/client";
import type { Bot, ThreadEntry, ThreadMessagePage, ThreadSnapshot } from "@tangow/contracts";
import { ThreadEntrySchema, ThreadSnapshotSchema } from "@tangow/contracts";
import { createSaveStore } from "@tangow/core";
import { SaveStoreProvider } from "@tangow/ui-web";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import type { NavigateFunction } from "react-router-dom";
import { BrowserRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ShellOverlaysProps = ComponentProps<typeof import("./shell-overlays").ShellOverlays>;

function identityTag(strings: TemplateStringsArray | string, ...values: unknown[]): string {
  if (typeof strings === "string") return strings;
  return strings.reduce((acc, part, index) => `${acc}${part}${values[index] ?? ""}`, "");
}
vi.mock("@lingui/core/macro", () => ({
  t: identityTag,
  msg: identityTag,
  plural: () => "",
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: identityTag, i18n: { locale: "en" } }),
  Trans: ({ children }: { children?: ReactNode }) => children,
  Plural: () => null,
}));
// Only the conversation column is under test; its neighbours read nothing of the preview.
vi.mock("./sidebar", () => ({ BotsSidebar: () => null }));
vi.mock("./sidebar-rail", () => ({ SidebarRail: () => null }));
const ui = vi.hoisted(() => ({ overlays: null as unknown as ShellOverlaysProps["overlays"] }));
vi.mock("./shell-overlays", async (original) => {
  const { ShellOverlays } = await original<typeof import("./shell-overlays")>();
  return {
    ShellOverlays: (props: ShellOverlaysProps) => {
      ui.overlays = props.overlays;
      return <ShellOverlays {...props} />;
    },
  };
});
vi.mock("./side-panel", () => ({ SidePanel: () => null, ComputerOverlay: () => null }));
vi.mock("../../components/ComputerUpdateProgress", () => ({ ComputerUpdateProgress: () => null }));

const server = vi.hoisted(() => ({
  session: { data: { user: { id: "me", name: "Me", image: null } } },
  space: "home",
  selectedSpace: null as string | null,
  bots: [] as Record<string, unknown>[],
  groups: [] as Record<string, unknown>[],
  /** What `threads.get` answers, by bot or group; a function answers late or fails. */
  threads: new Map<string, () => Promise<unknown>>(),
  head: vi.fn(),
  subscribed: [] as { botId?: string; cursor: number }[],
  /** Delivers an event to a thread's open subscription, by bot or group; an error drops it. */
  feeds: new Map<string, (event: unknown) => void>(),
  calls: [] as string[],
  voiceStatus: vi.fn(),
  openVoice: vi.fn(),
  answers: {} as Record<string, (input: never) => unknown>,
  widgetLibrary: vi.fn(),
}));
vi.mock("../../lib/live-voice", () => ({ openLiveVoice: server.openVoice }));
vi.mock("../../lib/auth", () => ({
  authClient: { useSession: () => server.session },
}));
vi.mock("../../lib/rpc", () => {
  const me = () => ({ userId: "me", spaceId: server.space, primaryBotId: null });
  const space = () => ({
    id: server.space,
    name: "Home",
    hasContent: true,
    bots: server.bots,
    groups: server.groups,
    botSections: [],
    directMessages: { position: null, hidden: false },
    pending: [],
  });
  const answers: Record<string, (input: never, options?: { signal?: AbortSignal }) => unknown> = {
    bootstrap: () => ({
      me: me(),
      bots: server.bots,
      groups: server.groups,
      spaces: [space()],
      botSections: [],
      archivedBots: [],
      archivedGroups: [],
      routines: [],
      thread: null,
    }),
    "spaces.list": () => ({ current: space(), spaces: [space()] }),
    "threads.get": ({ botId, groupId }: { botId?: string; groupId?: string }, options) =>
      Promise.race([
        server.threads.get(botId ?? groupId ?? "")!(),
        new Promise((_, reject) =>
          options?.signal?.addEventListener("abort", () => reject(options.signal?.reason)),
        ),
      ]),
    // By thread and part of it: around a message, before one, or the latest.
    "threads.messages": (input: {
      botId?: string;
      groupId?: string;
      around?: unknown;
      before?: string;
    }) =>
      server.threads.get(
        `${input.botId ?? input.groupId}:${input.around ? "around" : input.before ? "before" : "latest"}`,
      )!(),
    "threads.head": (input) => server.head(input),
    "threads.subscribe": (input: { botId?: string; groupId?: string; cursor: number }) => {
      server.subscribed.push(input);
      const next = () =>
        new Promise((resolve, reject) =>
          server.feeds.set(input.botId ?? input.groupId ?? "", (value) =>
            value instanceof Error ? reject(value) : resolve({ value, done: false }),
          ),
        );
      return { [Symbol.asyncIterator]: () => ({ next }) };
    },
    "threads.send": async () => (await server.threads.get("send")?.()) ?? {},
    "homeWidget.library": () => server.widgetLibrary(),
    "voice.status": () => server.voiceStatus(),
    "messaging.status": () => ({ enabled: false, providers: [], identities: [] }),
  };
  const node = (path: string): unknown =>
    new Proxy(() => undefined, {
      get: (_target, key) => node(path ? `${path}.${String(key)}` : String(key)),
      apply: async (_target, _self, [input, options]) => {
        server.calls.push(path);
        const answer = answers[path] ?? server.answers[path];
        return answer ? answer(input as never, options) : [];
      },
    });
  return {
    rpc: node(""),
    harnessAuth: node("harnessAuth"),
    selectedSpaceId: () => server.selectedSpace,
    selectSpace: () => true,
    clearSpaceSelection: () => undefined,
  };
});

// Loaded up front: the shell imports it only when Settings first opens.
import "../SettingsOverlay";
import { ShellPage } from "../Shell";

const signedIn = (id: string) => ({ data: { user: { id, name: "Me", image: null } } });
const bot = (id: string, more: Record<string, unknown> = {}) => ({
  id,
  name: id,
  spaceId: "home",
  threadId: `thread-${id}`,
  isOwner: true,
  status: "idle",
  avatarCharacter: "dan",
  sectionId: null,
  ...more,
});

/** A thread whose rows read `A 0`, `A 1`… and whose cursor is its last entry. */
function thread(id: string, count: number, more: Partial<ThreadSnapshot> = {}): ThreadSnapshot {
  return ThreadSnapshotSchema.parse({
    ...(id.startsWith("G") ? { groupId: id, groupName: id, members: [] } : { botId: id }),
    threadId: `thread-${id}`,
    entries: Array.from({ length: count }, (_, seq) => ({
      id: `${id}-${seq}`,
      seq,
      parentId: seq ? `${id}-${seq - 1}` : null,
      ts: new Date(Date.UTC(2026, 8, 1, 9, seq)).toISOString(),
      type: "user.message",
      payload: { source: "app", blocks: [{ kind: "text", text: `${id} ${seq}.` }] },
    })),
    cursor: count - 1,
    olderCursor: null,
    progress: [],
    run: null,
    ...more,
  });
}

const answer = (id: string, value: () => Promise<unknown>) => server.threads.set(id, value);
const reads = (id: string, count: number) => answer(id, async () => thread(id, count));
/** Holds every read of a thread until it is given one. */
function hold(id: string) {
  const waiting: ((value: unknown) => void)[] = [];
  answer(id, () => new Promise((resolve) => waiting.push(resolve)));
  return (value: ThreadSnapshot | ThreadMessagePage | Error) =>
    act(async () => {
      for (const resolve of waiting.splice(0))
        resolve(value instanceof Error ? Promise.reject(value) : value);
    });
}

let container: HTMLDivElement;
let root: Root;
let navigate: NavigateFunction;
function Navigator() {
  navigate = useNavigate();
  return null;
}

const settle = (ms = 0) => act(async () => vi.advanceTimersByTimeAsync(ms));
async function go(path: string) {
  await act(async () => navigate(path));
  await settle();
}
/** The person refocuses the window, which reads the roster again. */
async function rosterChanges() {
  await act(async () => window.dispatchEvent(new Event("focus")));
  await settle(100);
}
const preview = () => container.querySelector("main [inert] [data-testid=transcript]");
const live = () => container.querySelector("main :not([inert]) > [data-testid=transcript]");
const texts = (transcript: Element | null) =>
  [...(transcript?.querySelectorAll("[data-message-id]") ?? [])].map(
    (row) => /[A-Z] \d+(?=\.)/.exec(row.textContent)?.[0],
  );

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom animates nothing.
  Element.prototype.getAnimations = () => [];
  Element.prototype.animate = () => ({}) as Animation;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduced-motion"),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  // `AbortSignal.timeout` runs on the real clock.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const abort = new AbortController();
    setTimeout(() => abort.abort(new DOMException("Timed out", "TimeoutError")), ms);
    return abort.signal;
  });
  Element.prototype.scrollTo = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
  // jsdom has no layout: a 500 px list of 100 px rows.
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(500);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top = [...(this.parentElement?.children ?? [])].indexOf(this) * 100;
    return new DOMRect(0, top, 100, 100);
  });
  Object.assign(server, {
    session: signedIn("me"),
    space: "home",
    selectedSpace: null,
    groups: [],
  });
  server.bots = [bot("A"), bot("B"), bot("C")];
  server.threads.clear();
  server.widgetLibrary.mockReset().mockResolvedValue(widgets);
  server.subscribed.length = 0;
  server.feeds.clear();
  server.calls.length = 0;
  server.head.mockReset().mockRejectedValue(new Error("offline"));
  server.voiceStatus.mockReset().mockResolvedValue({ ready: false });
  server.openVoice.mockReset();
  server.answers = {};
  for (const id of ["A", "B", "C", "G"]) reads(id, 3);
  answer("A:around", async () => thread("A", 2));
  container = document.createElement("div");
  document.body.append(container);
  await load("/app/A");
  expect(texts(live())).toEqual(["A 0", "A 1", "A 2"]);
});

/** Loads the page afresh. */
async function load(path: string) {
  window.history.replaceState(null, "", path);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <SaveStoreProvider store={createSaveStore()}>
        <BrowserRouter>
          <Navigator />
          <Routes>
            <Route path="/app" element={<ShellPage />} />
            <Route path="/app/g/:groupId" element={<ShellPage />} />
            <Route path="/app/:botId" element={<ShellPage />} />
          </Routes>
        </BrowserRouter>
      </SaveStoreProvider>,
    ),
  );
  await settle();
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("shows the last thread's end at once, then what came while away", async () => {
  await go("/app/B");
  const release = hold("A");
  await go("/app/A");
  expect(texts(preview())).toEqual(["A 0", "A 1", "A 2"]);
  expect(live()).toBeNull();
  // Nothing takes the copy for a thread that was read.
  expect(container.querySelector("[data-testid=shell-root]")?.getAttribute("data-ready")).toBe(
    "false",
  );

  await release(thread("A", 5));
  expect(preview()).toBeNull();
  expect(texts(live())).toEqual(["A 0", "A 1", "A 2", "A 3", "A 4"]);
  expect(server.subscribed.at(-1)).toEqual({ botId: "A", cursor: 4 });
});

it("follows quick returns whichever read answers first", async () => {
  const releaseB = hold("B");
  const releaseA = hold("A");
  await go("/app/B");
  await go("/app/A");
  expect(texts(preview())).toEqual(["A 0", "A 1", "A 2"]);
  // B was never read, so leaving A again keeps A.
  await go("/app/B");
  expect(preview()).toBeNull();
  await go("/app/A");
  expect(texts(preview())).toEqual(["A 0", "A 1", "A 2"]);

  await releaseA(thread("A", 4));
  await releaseB(thread("B", 4));
  expect(texts(live())).toEqual(["A 0", "A 1", "A 2", "A 3"]);
});

it("keeps the preview through a timeout and starts from the read that lands", async () => {
  const releaseB = hold("B");
  await go("/app/B");
  hold("A");
  await go("/app/A");
  // Only the head answers: the thread moved from entry 2 to entry 6 meanwhile.
  server.head.mockResolvedValue({ threadId: "thread-A", cursor: 6 });
  await settle(2_000);
  expect(texts(preview())).toEqual(["A 0", "A 1", "A 2"]);
  expect(live()).toBeNull();

  reads("A", 7);
  await settle(3_000);
  await releaseB(thread("B", 4));
  expect(preview()).toBeNull();
  expect(texts(live()).at(-1)).toBe("A 6");
});

it("gives way to a thread cleared elsewhere", async () => {
  await go("/app/B");
  const release = hold("A");
  await go("/app/A");
  await release(thread("A", 0, { cursor: 9 }));
  expect(preview()).toBeNull();
  expect(texts(live())).toEqual([]);
});

it.each(["NOT_FOUND", "UNAUTHORIZED", "FORBIDDEN"])("is taken down by %s", async (code) => {
  await go("/app/B");
  const release = hold("A");
  await go("/app/A");
  expect(preview()).not.toBeNull();
  await release(new ORPCError(code));
  expect(preview()).toBeNull();
  expect(container.textContent).not.toContain("A 2.");
});

it("keeps one thread, and only the rows its end shows, however many are opened", async () => {
  reads("C", 40);
  for (let round = 0; round < 10; round += 1)
    for (const id of ["A", "B", "C"]) await go(`/app/${id}`);
  await go("/app/B");
  hold("A");
  hold("C");
  await go("/app/C");
  expect(texts(preview()).at(-1)).toBe("C 39");
  expect(texts(preview()).length).toBeLessThan(8);
  // B is now the last thread; A, left long before it, is gone.
  await go("/app/A");
  expect(preview()).toBeNull();
});

it.each<[string, () => Promise<void>]>([
  [
    "a bot someone else shared",
    async () => {
      server.bots = [bot("A", { isOwner: false }), bot("B")];
      await rosterChanges();
    },
  ],
  [
    "a bot whose thread was replaced",
    async () => {
      server.bots = [bot("A", { threadId: "thread-new" }), bot("B")];
      await rosterChanges();
    },
  ],
  [
    "a bot that was removed, then came back",
    async () => {
      server.bots = [bot("B")];
      await rosterChanges();
      server.bots = [bot("A"), bot("B")];
      await rosterChanges();
    },
  ],
  [
    "another signed-in person",
    async () => {
      server.session = signedIn("someone-else");
      await rosterChanges();
    },
  ],
  [
    "requests that go to another space",
    async () => {
      server.selectedSpace = "work";
      await rosterChanges();
    },
  ],
])("shows nothing of the thread for %s", async (_case, change) => {
  await go("/app/B");
  await change();
  hold("A");
  await go("/app/A");
  expect(preview()).toBeNull();
  expect(container.textContent).not.toContain("A 2.");
});

it("shows nothing for a jump to a message, nor afterwards for the page it opened", async () => {
  await go("/app/B");
  const release = hold("A");
  await go("/app/A?m=A-1");
  expect(preview()).toBeNull();
  await release(thread("A", 60, part("A", 57, 59)));
  expect(texts(live())).toEqual(["A 0", "A 1"]);

  await go("/app/B");
  hold("A");
  await go("/app/A");
  expect(preview()).toBeNull();
});

it("shows nothing of a page left right after sending from it, before the thread's end is back", async () => {
  await go("/app/B");
  const release = hold("A");
  await go("/app/A?m=A-1");
  await release(thread("A", 60, part("A", 57, 59)));
  expect(texts(live())).toEqual(["A 0", "A 1"]);
  hold("A");
  const composer = container.querySelector<HTMLTextAreaElement>("main textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      composer,
      "Hello",
    );
    composer.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    composer.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
  );
  expect(server.calls).toContain("threads.send");
  await go("/app/B");
  await go("/app/A");
  expect(preview()).toBeNull();
});

it("shows nothing of a thread left while one of its messages was being edited", async () => {
  await act(async () =>
    container.querySelector<HTMLElement>("[data-testid=message-edit]")?.click(),
  );
  expect(container.querySelector("[data-rewound]")).not.toBeNull();
  await go("/app/B");
  hold("A");
  await go("/app/A");
  expect(preview()).toBeNull();
});

/** Clears the open thread from its menu's confirmation. */
async function clearOpenThread() {
  await act(async () => ui.overlays.setClearTarget({ kind: "bot", chat: server.bots[0] as Bot }));
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>("[role=alertdialog] button")]
      .find((button) => button.textContent === "Clear")!
      .click(),
  );
  expect(server.calls).toContain("threads.clear");
}
/** Edits the open thread's last message and sends it again. */
async function rewindOpenThread() {
  await act(async () =>
    [...container.querySelectorAll<HTMLElement>("[data-testid=message-edit]")].at(-1)!.click(),
  );
  await act(async () =>
    container
      .querySelector("main textarea")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
  );
  expect(server.calls).toContain("threads.send");
  expect(container.querySelector("[data-rewound]")).toBeNull();
}

it.each([
  ["cleared", clearOpenThread],
  ["rewound", rewindOpenThread],
])("shows nothing of a thread %s, then left before its rows went", async (_case, cut) => {
  hold("A");
  await cut();
  // The feed has not said so yet: what was removed is still on screen.
  expect(texts(live())).toEqual(["A 0", "A 1", "A 2"]);
  await go("/app/B");
  await go("/app/A");
  expect(preview()).toBeNull();
  expect(container.textContent).not.toContain("A 2.");
});

it("leaves groups out, and still returns to the private thread left before one", async () => {
  server.groups = [{ id: "G", name: "G", members: [], people: [], threadId: "thread-G" }];
  await rosterChanges();
  await go("/app/g/G");
  expect(texts(live())).toEqual(["G 0", "G 1", "G 2"]);
  hold("A");
  await go("/app/A");
  expect(texts(preview())).toEqual(["A 0", "A 1", "A 2"]);
  hold("G");
  await go("/app/g/G");
  expect(preview()).toBeNull();
});

/** Entries `from` to `to` of a longer thread. */
function part(id: string, from: number, to: number): ThreadMessagePage {
  const { threadId, entries } = thread(id, to + 1);
  return {
    threadId,
    entries: entries.slice(from),
    olderCursor: from ? (entries[from]!.id as ThreadEntry["id"]) : null,
  };
}
/** A thread of 60 entries: a read returns the last three, the page around `10` stops far from them. */
function longThread(id: string) {
  answer(id, async () => thread(id, 60, part(id, 57, 59)));
  answer(`${id}:around`, async () => part(id, 9, 11));
  answer(`${id}:latest`, async () => part(id, 57, 59));
}
const WINDOW = (id: string) => [`${id} 9`, `${id} 10`, `${id} 11`];
const END = (id: string) => [`${id} 57`, `${id} 58`, `${id} 59`];
const count = (path: string) => server.calls.filter((call) => call === path).length;

/** An event lands on the thread's open feed. */
async function emit(id: string, seq: number, type: string, more: Record<string, unknown> = {}) {
  await act(async () =>
    server.feeds.get(id)!({
      id: `event-${seq}`,
      spaceId: "home",
      threadId: `thread-${id}`,
      botId: "A",
      seq,
      type,
      payload: {},
      createdAt: "2026-09-01T10:00:00.000Z",
      ...more,
    }),
  );
  await settle();
}
/** The thread's next entry lands. */
const arrives = (id: string, seq: number) =>
  emit(id, seq, "session.entry.appended", {
    payload: { entries: part(id, seq, seq).entries },
  });
/** The same page, whose last message answers the one numbered `parent`. */
function answering(id: string, page: ThreadMessagePage, parent: number): ThreadMessagePage {
  const last = page.entries.at(-1)!;
  const replyTo = { entryId: `${id}-${parent}` };
  return {
    ...page,
    entries: [
      ...page.entries.slice(0, -1),
      ThreadEntrySchema.parse({ ...last, payload: { ...last.payload, replyTo } }),
    ],
  };
}
/** Opens a long thread whose last message answers one no loaded page holds. */
async function openWithDistantReply(id: string, path: string) {
  longThread(id);
  answer(id, async () => thread(id, 60, answering(id, part(id, 57, 59), 10)));
  await go(path);
  expect(texts(live())).toEqual(END(id));
  server.calls.length = 0;
}
const press = (selector: string) =>
  act(async () => container.querySelector<HTMLElement>(`main ${selector}`)!.click());
const openReply = () => press("[data-testid=reply-parent-preview]");
const loadEarlier = () => press("[data-testid=transcript] > button");
const jumpToLatest = () => press("[aria-label='Jump to latest']");

const chats = [
  ["a private chat", "B", "/app/B"],
  ["a group", "G", "/app/g/G"],
] as const;
const withGroup = async () => {
  server.groups = [{ id: "G", name: "G", members: [], people: [], threadId: "thread-G" }];
  await rosterChanges();
};

it.each(chats)(
  "opens %s on an older message with one read of it, and stays there",
  async (_case, id, path) => {
    await withGroup();
    longThread(id);
    // The page around the message answers after the thread does.
    const release = hold(`${id}:around`);
    server.calls.length = 0;
    await go(`${path}?m=${id}-10`);
    await settle(100);
    expect(texts(live())).toEqual([]);
    await release(part(id, 9, 11));
    await settle(3_000);
    expect(texts(live())).toEqual(WINDOW(id));
    expect([count("threads.get"), count("threads.messages")]).toEqual([1, 1]);
    await arrives(id, 60);
    expect(texts(live())).toEqual([...WINDOW(id), `${id} 60`]);
  },
);

it.each(chats)("keeps what lands in %s while a jump loads", async (_case, id, path) => {
  await withGroup();
  await openWithDistantReply(id, path);
  const release = hold(`${id}:around`);
  await openReply();
  await settle();
  await arrives(id, 60);
  await release(part(id, 9, 11));
  await arrives(id, 61);
  expect(texts(live())).toEqual([...WINDOW(id), `${id} 60`, `${id} 61`]);
  expect(count("threads.get")).toBe(0);
});

const widgets = {
  primaryBot: { botId: "C", spaceId: "home", name: "C" },
  widgets: [
    { id: "default", isDefault: true, shown: true, html: null, botName: "C", versions: [] },
  ],
};
const openLibrary = () => act(async () => navigate("/app/A", { state: { library: true } }));

it("keeps the next chat and its draft when a widget request finishes after leaving the Library", async () => {
  const accept = hold("send");
  await openLibrary();
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[aria-label="New widget"]')!.click(),
  );
  expect(server.calls).toContain("threads.send");
  await go("/app/B");
  const composer = container.querySelector<HTMLTextAreaElement>("main textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      composer,
      "Still writing",
    );
    composer.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await accept(thread("C", 1));
  await settle();
  expect(location.pathname).toBe("/app/B");
  expect(container.querySelector<HTMLTextAreaElement>("main textarea")?.value).toBe(
    "Still writing",
  );
});

it("retries a failed widget read, then keeps its cards when a refresh fails", async () => {
  server.widgetLibrary.mockRejectedValueOnce(new Error("offline"));
  await openLibrary();
  const retry = container.querySelector<HTMLButtonElement>('[role="alert"] button');
  expect(retry?.textContent).toBe("Retry");
  await act(async () => retry!.click());
  expect(container.querySelector('[data-testid="library"]')?.textContent).toContain("Chosen by C");
  expect(container.querySelector('[role="alert"]')).toBeNull();
  server.widgetLibrary.mockRejectedValueOnce(new Error("offline"));
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(server.widgetLibrary).toHaveBeenCalledTimes(3);
  expect(container.querySelector('[data-testid="library"]')?.textContent).toContain("Chosen by C");
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

async function sendMessage() {
  const box = container.querySelector<HTMLTextAreaElement>("main textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Hi");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
  );
  expect(server.calls).toContain("threads.send");
}

it.each([
  ["Jump to latest", jumpToLatest],
  ["a sent message", sendMessage],
])("leaves the end in view when %s follows a jump still loading", async (_case, act) => {
  await openWithDistantReply("B", "/app/B");
  const release = hold("B:around");
  await openReply();
  await settle();
  await act();
  await release(part("B", 9, 11));
  await settle(100);
  expect(texts(live())).toEqual(END("B"));
});

it("lets a jump asked for after a message was sent land", async () => {
  await openWithDistantReply("B", "/app/B");
  const accept = hold("send");
  await sendMessage();
  await openReply();
  await settle(100);
  await accept(thread("B", 0));
  await arrives("B", 60);
  expect(texts(live())).toEqual([...WINDOW("B"), "B 60"]);
});

it.each([
  ["Jump to latest", jumpToLatest],
  ["a sent message", sendMessage],
])("goes from a linked message, and what came before it, to the end on %s", async (_case, act) => {
  longThread("B");
  await go("/app/B?m=B-10");
  await settle(100);
  answer("B:before", async () => part("B", 6, 8));
  await loadEarlier();
  expect(texts(live())).toEqual(["B 6", "B 7", "B 8", ...WINDOW("B")]);
  // The bot is writing: its progress lands while the end is read.
  const reads = [hold("B"), hold("B:latest")] as const;
  await act();
  await emit("B", 60, "thread.progress");
  await reads[0](thread("B", 60, part("B", 57, 59)));
  await reads[1](part("B", 57, 59));
  await settle(100);
  expect(texts(live())).toEqual(END("B"));
});

it("shows a jump's page alone when a refresh replaced the one it started from", async () => {
  longThread("B");
  answer("B:around", async () => answering("B", part("B", 9, 11), 2));
  await go("/app/B?m=B-10");
  await settle(100);
  const release = hold("B:around");
  await openReply();
  await settle();
  answer("B", async () => thread("B", 60, { ...part("B", 57, 59), cursor: 60 }));
  await emit("B", 60, "run.completed", { runId: "run" });
  expect(texts(live())).toEqual(END("B"));
  // Nobody has seen the end yet, but it did not just arrive.
  expect(live()!.querySelector(".animate-arrive")).toBeNull();
  await release(part("B", 1, 3));
  expect(texts(live())).toEqual(["B 1", "B 2", "B 3"]);
});

it("leaves out earlier messages asked for before a jump moved elsewhere", async () => {
  await openWithDistantReply("B", "/app/B");
  const release = hold("B:before");
  await loadEarlier();
  await openReply();
  await settle(100);
  await release(part("B", 54, 56));
  expect(texts(live())).toEqual(WINDOW("B"));
});

it("opens a group afresh from a link when the bot opened in between was never read", async () => {
  await withGroup();
  longThread("G");
  server.head.mockResolvedValue({ threadId: "thread-G", cursor: 60 });
  await go("/app/g/G");
  hold("B");
  await go("/app/B");
  answer("G", async () => thread("G", 61, part("G", 58, 60)));
  await go("/app/g/G?m=G-10");
  await settle(3_000);
  expect(texts(live())).toEqual(WINDOW("G"));
});

it("shows the thread's end while a linked message is slow, then the message", async () => {
  longThread("B");
  server.head.mockResolvedValue({ threadId: "thread-B", cursor: 59 });
  const release = hold("B:around");
  await go("/app/B?m=B-10");
  await settle(3_000);
  expect(texts(live())).toEqual(END("B"));
  await release(part("B", 9, 11));
  await settle(3_000);
  expect(texts(live())).toEqual(WINDOW("B"));
});

it("follows a link into a group on a fresh load", async () => {
  await act(async () => root.unmount());
  server.groups = [{ id: "G", name: "G", members: [], people: [], threadId: "thread-G" }];
  longThread("G");
  // The message's page answers after the roster has opened the group.
  const release = hold("G:around");
  await load("/app/g/G?m=G-10");
  await release(part("G", 9, 11));
  await settle(3_000);
  expect(texts(live())).toEqual(WINDOW("G"));
});

const dropConnection = (id: string) =>
  act(async () => server.feeds.get(id)!(new Error("network connection was lost")));

it.each(
  chats.flatMap(([name, id, path]) => [
    [`${name} on screen`, id, path, true] as const,
    [`${name} behind another window`, id, path, false] as const,
  ]),
)("reads %s once after a dropped connection, however many runs it missed", async (...row) => {
  const [, id, path, focused] = row;
  const notified: string[] = [];
  vi.stubGlobal(
    "Notification",
    class {
      static permission = "granted";
      constructor(_title: string, options: { body: string }) {
        notified.push(options.body);
      }
    },
  );
  server.bots = [bot("A", { notifyOnFinish: true }), bot("B", { notifyOnFinish: true })];
  await withGroup();
  await go(path);
  vi.spyOn(document, "hasFocus").mockReturnValue(focused);
  await dropConnection(id);
  server.calls.length = 0;
  reads(id, 12);
  await settle(250);
  const botId = id === "G" ? "A" : id;
  for (const run of [1, 2, 3]) {
    const seq = run * 3;
    const more = { botId, runId: `run-${run}` };
    await emit(id, seq, "run.started", more);
    const reply = ThreadEntrySchema.parse({
      id: `reply-${run}`,
      seq: seq + 1,
      parentId: `${id}-2`,
      ts: "2026-09-01T10:00:00.000Z",
      type: "assistant.text",
      ...more,
      payload: { blocks: [{ kind: "text", text: `Done ${run}.` }] },
    });
    await emit(id, seq + 1, "session.entry.appended", { ...more, payload: { entries: [reply] } });
    await emit(id, seq + 2, "run.completed", more);
  }
  expect(count("threads.get")).toBe(1);
  expect(count("spaces.list")).toBe(1);
  expect(count("threads.markRead")).toBe(focused ? 1 : 0);
  expect(notified).toEqual(focused ? [] : ["Done 1.", "Done 2.", "Done 3."]);

  // What lands next is live again.
  await arrives(id, 12);
  await emit(id, 13, "run.completed", { botId, runId: "run-4" });
  expect(texts(live()).at(-1)).toBe(`${id} 12`);
  expect(count("threads.get")).toBe(2);
});

it("reads a reply that the voice gave alone in the open conversation", async () => {
  server.bots = [bot("A")];
  await go("/app/A");
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  server.calls.length = 0;
  const reply = {
    ...part("A", 12, 12).entries[0],
    type: "bot.text",
    botId: "A",
    payload: { blocks: [{ kind: "text", text: "Rome." }], voice: true },
  };
  await emit("A", 12, "session.entry.appended", { payload: { entries: [reply] } });
  expect(count("threads.markRead")).toBe(1);
});

it("drops the earlier messages it had loaded when the thread was cleared while disconnected", async () => {
  longThread("B");
  await go("/app/B");
  answer("B:before", async () => part("B", 54, 56));
  await loadEarlier();
  await dropConnection("B");
  const clear = {
    id: "clear",
    seq: 60,
    parentId: null,
    ts: "2026-09-01T10:00:00.000Z",
    type: "clear",
    payload: {},
  };
  answer("B", async () =>
    thread("B", 0, { cursor: 60, entries: [ThreadEntrySchema.parse(clear)] }),
  );
  server.calls.length = 0;
  await settle(250);
  await emit("B", 60, "session.entry.appended", { payload: { entries: [clear] } });
  expect(live()!.textContent).not.toMatch(/B \d+\./);
  expect(container.querySelector("main [data-testid=transcript] > button")).toBeNull();
  expect(count("threads.get")).toBe(2);
});

describe("the voice button pressed while the change made in Settings is still being read", () => {
  let refreshes: ((status: unknown) => void)[];
  const settings = () => document.querySelector("[data-testid=user-settings]");
  const answer = (index: number, live: boolean) =>
    act(async () => refreshes.at(index)!({ ready: true, configured: true, live }));

  beforeEach(async () => {
    act(() => root.unmount());
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    server.voiceStatus.mockResolvedValue({ ready: true, configured: true });
    server.openVoice.mockReturnValue({
      close: vi.fn(),
      setMicrophone: vi.fn(),
      setSilent: vi.fn(),
    });
    await load("/app/A");
    refreshes = [];
    server.voiceStatus.mockImplementation(() => new Promise((resolve) => refreshes.push(resolve)));
    for (const visit of [1, 2]) {
      await act(async () => ui.overlays.openSettings("usage"));
      await settle();
      await act(async () =>
        document.querySelector<HTMLButtonElement>('[aria-label="Close user settings"]')!.click(),
      );
      await settle();
      expect(settings()).toBeNull();
      expect(refreshes).toHaveLength(visit);
    }
    await act(async () => document.querySelector<HTMLElement>("[data-testid=open-voice]")!.click());
    await settle();
    expect(settings()).toBeNull();
  });

  it("opens the voice once the latest answer says that it can, not on an older one", async () => {
    await answer(0, true);
    expect(server.openVoice).not.toHaveBeenCalled();
    await answer(1, true);
    expect(server.openVoice).toHaveBeenCalledOnce();
    expect(settings()).toBeNull();
  });

  it("opens Settings when no service is connected after all", async () => {
    await answer(1, false);
    await settle();
    expect(settings()).not.toBeNull();
    expect(server.openVoice).not.toHaveBeenCalled();
  });

  it("opens nothing once Settings cover the conversation again", async () => {
    await act(async () => ui.overlays.openSettings("usage"));
    await settle();
    await answer(1, true);
    await settle();
    expect(server.openVoice).not.toHaveBeenCalled();
  });

  it("opens nothing while the person is in another window", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    await answer(1, true);
    expect(server.openVoice).not.toHaveBeenCalled();
  });

  it("opens nothing once the person went to another bot", async () => {
    await go("/app/B");
    await answer(1, true);
    await go("/app/A");
    expect(server.openVoice).not.toHaveBeenCalled();
    expect(settings()).toBeNull();
  });
});

it("leaves why the voice stopped out of the preview, since it may be open again by then", async () => {
  server.voiceStatus.mockResolvedValue({ live: true });
  server.openVoice.mockReturnValue({
    close: vi.fn(),
    setMicrophone: vi.fn(),
    setSilent: vi.fn(),
  });
  act(() => root.unmount());
  await load("/app/A");
  await act(async () =>
    container.querySelector<HTMLButtonElement>("[data-testid=open-voice]")!.click(),
  );
  await act(async () => server.openVoice.mock.lastCall![0].onEnd("idle"));
  expect(live()!.textContent).toContain("Voice stopped");

  await go("/app/B");
  hold("A");
  await go("/app/A");
  expect(texts(preview())).toEqual(["A 0", "A 1", "A 2"]);
  expect(preview()!.textContent).not.toContain("Voice stopped");
});

describe("the voice button with no voice service connected", () => {
  const button = (name: string | RegExp) =>
    [...document.querySelectorAll<HTMLButtonElement>("button")].find((item) => {
      const label = item.getAttribute("aria-label") ?? item.textContent ?? "";
      return typeof name === "string" ? label === name : name.test(label);
    });
  async function press(name: string | RegExp) {
    expect(button(name), String(name)).toBeDefined();
    await act(async () => button(name)!.click());
    await settle();
  }
  const settings = () => document.querySelector("[data-testid=user-settings]");
  const title = () => settings()?.querySelector("h2")?.textContent;
  const caption = () => settings()?.querySelector("[data-testid=voice-page] h2")?.textContent;
  const openedFor = () => server.openVoice.mock.calls.map(([{ botId }]) => botId);

  let connected: string[];
  beforeEach(async () => {
    connected = [];
    server.voiceStatus.mockImplementation(async () => ({
      live: connected.length > 0,
      liveProvider: connected[0],
      liveConnections: Object.fromEntries(connected.map((id) => [id, "connected"])),
      relay: connected[0] === "gemini",
    }));
    server.openVoice.mockReturnValue({
      close: vi.fn(),
      setMicrophone: vi.fn(),
      setSilent: vi.fn(),
    });
    const service = { description: "", transcribe: false, synthesize: false };
    server.answers = {
      "voice.catalog": () => [
        {
          ...service,
          id: "openai",
          name: "OpenAI",
          live: { name: "ChatGPT", subscription: "openai-codex" },
        },
        { ...service, id: "gemini", name: "Google Gemini", live: { name: "Google Gemini" } },
        { ...service, id: "cartesia", name: "Cartesia", synthesize: true },
      ],
      "voice.connect": ({ provider }: { provider: string }) => connected.push(provider),
      "models.list": () => [
        {
          id: "model",
          label: "Model",
          provider: "openai-codex",
          providerName: "ChatGPT",
          auth: "oauth",
          signIn: "device-code",
        },
      ],
      "models.beginOAuth": () => ({
        loginId: "login",
        mode: "device-code",
        verificationUri: "https://example.com/device",
        userCode: "FAKE-CODE",
      }),
      "models.completeOAuth": () => ({ status: "ready" }),
      "models.finishOAuth": () => connected.push("openai"),
    };
    vi.stubGlobal("open", vi.fn());
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    act(() => root.unmount());
    await load("/app/A");
  });

  async function pasteKey() {
    const key = settings()!.querySelector<HTMLInputElement>("input[type=password]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        key,
        "fixture-key",
      );
      key.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("Connect");
  }

  it.each([
    ["a key", /^Google Gemini/, pasteKey, true],
    ["a subscription", /^ChatGPT/, () => press(/^Sign in/), false],
  ])("leads through connecting %s to that bot's voice", async (_how, service, connect, relays) => {
    await press("Voice");
    expect(title()).toBe("Voice mode");
    expect(caption()).toBe("Choose a service to talk to A");
    await press(service);
    expect(server.openVoice).not.toHaveBeenCalled();
    await connect();
    expect(settings()).toBeNull();
    expect(openedFor()).toEqual(["A"]);
    expect(server.openVoice.mock.calls[0]?.[0].relays).toBe(relays);
  });

  it("waits for the person to come back from the sign-in page", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    await press("Voice");
    await press(/^ChatGPT/);
    await press(/^Sign in/);
    expect(server.openVoice).not.toHaveBeenCalled();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    await rosterChanges();
    expect(openedFor()).toEqual(["A"]);
    expect(settings()).toBeNull();
  });

  it("starts nothing if Settings closed before the person came back", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    await press("Voice");
    await press(/^ChatGPT/);
    await press(/^Sign in/);
    await press("Close user settings");
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    await rosterChanges();
    expect(server.openVoice).not.toHaveBeenCalled();
  });

  it.each<[string, () => Promise<unknown>]>([
    ["closing Settings", () => press("Close user settings")],
    ["opening another section", () => press("Usage")],
    ["choosing another connection", () => press(/^Cartesia/)],
    ["changing bot", () => go("/app/B")],
  ])("starts nothing later after %s", async (_way, leave) => {
    await press("Voice");
    await press(/^Google Gemini/);
    await leave();
    if (!settings()) await act(async () => ui.overlays.openSettings("voice"));
    await act(async () =>
      document.querySelector<HTMLElement>("[data-testid=settings-nav-voice]")!.click(),
    );
    await settle();
    if (button(/^Voice mode/)) await press(/^Voice mode/);
    expect(caption()).toBeUndefined();
    await press(/^Google Gemini/);
    await pasteKey();
    expect(server.openVoice).not.toHaveBeenCalled();
  });

  it("starts nothing for a service connected from another window", async () => {
    await press("Voice");
    connected.push("gemini");
    await rosterChanges();
    await press("Close voice settings");
    expect(server.openVoice).not.toHaveBeenCalled();
  });

  it("leads from a voice that could not open to what repairs it, starting nothing", async () => {
    connected = ["openai"];
    act(() => root.unmount());
    await load("/app/A");
    async function failWith(end: "refused" | "quota") {
      await press("Voice");
      await act(async () => server.openVoice.mock.lastCall![0].onEnd(end));
      await settle();
    }
    await failWith("refused");
    await press("Reconnect");
    expect(live()!.textContent).not.toContain("ChatGPT");
    expect(button(/^Sign in/)).toBeDefined();
    await press("Close user settings");

    await failWith("quota");
    await press("Change service");
    expect(title()).toBe("Voice mode");
    expect(caption()).toBeUndefined();
    await press(/^Google Gemini/);
    await pasteKey();
    expect(title()).toBe("Voice mode");
    expect(server.openVoice).toHaveBeenCalledTimes(2);
  });

  it("comes back to Voice mode from a connection opened in Settings, starting nothing", async () => {
    await act(async () => ui.overlays.openSettings("voice"));
    await settle();
    await press(/^Voice mode/);
    expect(caption()).toBeUndefined();
    await press(/^Google Gemini/);
    await pasteKey();
    expect(title()).toBe("Voice mode");
    expect(button("Google Gemini")?.getAttribute("aria-pressed")).toBe("true");
    expect(server.openVoice).not.toHaveBeenCalled();
  });

  it("opens Settings straight on a connection, or on Voice mode asking for no bot", async () => {
    const connection = { key: "model:openai-codex", title: "ChatGPT" } as const;
    await act(async () => ui.overlays.openSettings("providers", { connection }));
    await settle();
    expect(button(/^Sign in/)).toBeDefined();
    await press("Close user settings");

    await act(async () => ui.overlays.openVoiceSettings());
    await settle();
    expect(title()).toBe("Voice mode");
    expect(caption()).toBeUndefined();
    await press(/^Google Gemini/);
    await pasteKey();
    expect(server.openVoice).not.toHaveBeenCalled();
  });
});
