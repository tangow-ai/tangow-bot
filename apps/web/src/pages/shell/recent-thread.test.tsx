// @vitest-environment jsdom

import { ORPCError } from "@orpc/client";
import type { Bot, ThreadSnapshot } from "@tangow/contracts";
import { ThreadSnapshotSchema } from "@tangow/contracts";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import type { NavigateFunction } from "react-router-dom";
import { BrowserRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type ShellOverlaysProps = ComponentProps<typeof import("./shell-overlays").ShellOverlays>;

function identityTag(strings: TemplateStringsArray, ...values: unknown[]): string {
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
  calls: [] as string[],
}));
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
    // The page around a message stops short of the thread's end.
    "threads.messages": async ({ botId }: { botId: string }) => ({
      ...((await server.threads.get(`${botId}:around`)!()) as object),
    }),
    "threads.head": (input) => server.head(input),
    "threads.subscribe": (input: { botId?: string; cursor: number }) => {
      server.subscribed.push(input);
      return { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => undefined) }) };
    },
    "voice.status": () => ({ ready: false }),
    "messaging.status": () => ({ enabled: false, providers: [], identities: [] }),
  };
  const node = (path: string): unknown =>
    new Proxy(() => undefined, {
      get: (_target, key) => node(path ? `${path}.${String(key)}` : String(key)),
      apply: async (_target, _self, [input, options]) => {
        server.calls.push(path);
        return answers[path] ? answers[path](input as never, options) : [];
      },
    });
  return {
    rpc: node(""),
    selectedSpaceId: () => server.selectedSpace,
    selectSpace: () => true,
    clearSpaceSelection: () => undefined,
  };
});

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
  return (value: ThreadSnapshot | Error) =>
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
    (row) => /\w+ \d+(?=\.)/.exec(row.textContent)?.[0],
  );

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom animates nothing.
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
  server.subscribed.length = 0;
  server.calls.length = 0;
  server.head.mockReset().mockRejectedValue(new Error("offline"));
  for (const id of ["A", "B", "C", "G"]) reads(id, 3);
  answer("A:around", async () => thread("A", 2));
  window.history.replaceState(null, "", "/app/A");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <BrowserRouter>
        <Navigator />
        <Routes>
          <Route path="/app" element={<ShellPage />} />
          <Route path="/app/g/:groupId" element={<ShellPage />} />
          <Route path="/app/:botId" element={<ShellPage />} />
        </Routes>
      </BrowserRouter>,
    ),
  );
  await settle();
  expect(texts(live())).toEqual(["A 0", "A 1", "A 2"]);
});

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
  await release(thread("A", 3));
  expect(texts(live())).toEqual(["A 0", "A 1"]);

  await go("/app/B");
  hold("A");
  await go("/app/A");
  expect(preview()).toBeNull();
});

it("shows nothing of a page left right after sending from it, before the thread's end is back", async () => {
  await go("/app/A?m=A-1");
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
