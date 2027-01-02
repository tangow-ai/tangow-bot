// @vitest-environment jsdom
import { act, createElement, useEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => ({
  threads: { markRead: vi.fn(async () => undefined), markUnread: vi.fn() },
  spaces: { list: vi.fn() },
  bots: { listArchived: vi.fn(async () => []), reorder: vi.fn() },
  groups: { listArchived: vi.fn(async () => []) },
  botSections: { reorder: vi.fn() },
  bootstrap: vi.fn(),
}));
const bot = (id: string) => ({ id, name: id, unread: true });
const BOTS = [bot("A"), bot("B")];
vi.mock("../../lib/rpc", () => ({ rpc }));
vi.mock("../../lib/performance", () => ({ markOnce: () => undefined }));
vi.mock("../../lib/bootstrap", () => ({
  takeInitialBootstrap: async () => ({
    me: {},
    bots: BOTS,
    botSections: [],
    archivedBots: [],
    archivedGroups: [],
    groups: [],
    spaces: [{ hasContent: true, bots: [] }],
    thread: { botId: "A" },
    routines: [],
  }),
}));

import { useRoster } from "./use-roster";

let phone = true;
let latest: ReturnType<typeof useRoster>;
let redraws = 0;
let root: Root;
const navigate = vi.fn();

function Roster({ botId }: { botId?: string }) {
  latest = useRoster({ botId, groupId: undefined, navigate, onBootstrapThread: () => undefined });
  useEffect(() => {
    redraws += 1;
  });
  return null;
}

async function show(botId?: string) {
  await act(async () => root.render(createElement(Roster, { botId })));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width: 767px") ? phone : !phone,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  rpc.spaces.list.mockResolvedValue({
    current: { bots: BOTS, botSections: [], groups: [] },
    spaces: [{ hasContent: true, bots: [] }],
  });
  navigate.mockReset();
  rpc.threads.markRead.mockClear();
  phone = true;
  root = createRoot(document.createElement("div"));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("leaves the phone's bot list on its own page, reading no chat behind it", async () => {
  await show();
  expect(navigate).not.toHaveBeenCalled();
  expect(rpc.threads.markRead).not.toHaveBeenCalled();

  // Into the chat the list kept behind it: only the route changes, and the chat is read.
  await show("A");
  expect(rpc.threads.markRead).toHaveBeenCalledWith({ botId: "A" }, { context: {} });
});

it("reopens the last chat, not the first bot, when the list widens to desktop", async () => {
  await show("B");
  await show();
  expect(latest.active?.id).toBe("B");
  phone = false;
  await act(async () => {
    await latest.refreshBots();
  });
  expect(navigate).toHaveBeenLastCalledWith("/app/B", { replace: true });
});

it("shows the chosen space before its lists load, and lets the last switch win", async () => {
  await show("A");
  const replies: Array<(value: unknown) => void> = [];
  rpc.bootstrap.mockImplementation(() => new Promise((resolve) => replies.push(resolve)));
  const lists = (spaceId: string) => ({
    me: { spaceId },
    bots: [bot(`${spaceId}-bot`)],
    botSections: [],
    archivedBots: [],
    archivedGroups: [],
    groups: [],
    spaces: [],
  });

  let first: Promise<string | null> | undefined;
  let second: Promise<string | null> | undefined;
  act(() => {
    first = latest.switchSpace("work");
  });
  expect(latest.switchingSpaceId).toBe("work");
  act(() => {
    second = latest.switchSpace("home");
  });
  expect(latest.switchingSpaceId).toBe("home");

  // The earlier switch's lists arrive last-but-one: dropped, and the column stays on the target.
  await act(async () => replies[0]?.(lists("work")));
  expect(await first).toBeNull();
  expect(latest.switchingSpaceId).toBe("home");

  await act(async () => replies[1]?.(lists("home")));
  expect(await second).toBe("/app");
  expect(latest.switchingSpaceId).toBeNull();
  expect(latest.bootstrapMe?.spaceId).toBe("home");
});

it("saves quick section moves one after another, and a refresh meanwhile keeps the new order", async () => {
  await show("A");
  const section = (id: string) => ({ id, name: id, icon: null });
  const serverOrder = { ids: ["a", "b", "c"] };
  rpc.spaces.list.mockImplementation(async () => ({
    current: { bots: BOTS, botSections: serverOrder.ids.map(section), groups: [] },
    spaces: [
      {
        id: "s",
        hasContent: true,
        bots: BOTS,
        groups: [],
        botSections: serverOrder.ids.map(section),
        directMessages: { position: null, hidden: false },
      },
    ],
  }));
  await act(async () => {
    await latest.refreshBots();
  });
  const saves: Array<() => void> = [];
  rpc.botSections.reorder.mockImplementation(
    ({ sectionIds }: { sectionIds: string[] }) =>
      new Promise<void>((resolve) =>
        saves.push(() => {
          serverOrder.ids = sectionIds;
          resolve();
        }),
      ),
  );
  const order = () => latest.spaces.find((space) => space.id === "s")?.botSections.map((s) => s.id);

  act(() => void latest.reorderSections("s", { sectionIds: ["b", "a", "c"], directMessagesAt: 3 }));
  // A poll lands while the first save is on its way: the list keeps the move.
  await act(async () => {
    await latest.refreshBots();
  });
  expect(order()).toEqual(["b", "a", "c"]);

  act(() => void latest.reorderSections("s", { sectionIds: ["b", "c", "a"], directMessagesAt: 3 }));
  expect(rpc.botSections.reorder).toHaveBeenCalledTimes(1);

  await act(async () => saves[0]?.());
  expect(rpc.botSections.reorder).toHaveBeenCalledTimes(2);
  expect(rpc.botSections.reorder).toHaveBeenLastCalledWith(
    { sectionIds: ["b", "c", "a"], directMessagesAt: 3 },
    { context: { spaceId: "s" } },
  );
  await act(async () => saves[1]?.());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(order()).toEqual(["b", "c", "a"]);
});

/** The server's lists, parsed into new objects on every read as a response is. */
function serve() {
  const server = {
    bots: BOTS,
    botSections: [{ id: "s", name: "Work", icon: null }],
    groups: [{ id: "g", name: "Team", members: [{ botId: "A" }, { botId: "B" }] }],
  };
  rpc.spaces.list.mockImplementation(async () =>
    structuredClone({ current: server, spaces: [{ id: "home", hasContent: true, ...server }] }),
  );
  return server;
}
const poll = () => act(async () => latest.refreshBots());

it("redraws only what a poll changed", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const server = serve();
  await show("A");
  await poll();

  const before = latest;
  const drawn = redraws;
  await poll();
  expect(redraws).toBe(drawn);

  const [a, b] = BOTS as [(typeof BOTS)[0], (typeof BOTS)[0]];
  const renamed = { ...b, name: "Renamed" };
  server.bots = [a, renamed];
  await poll();
  expect(latest.bots).toEqual(server.bots);
  expect(latest.spaces[0]?.bots).toEqual(server.bots);
  expect(latest.bots[0]).toBe(before.bots[0]);
  expect(latest.groups).toBe(before.groups);
  expect(latest.botSections).toBe(before.botSections);

  server.bots = [renamed, a];
  await poll();
  expect(latest.bots.map((item) => item.id)).toEqual(["B", "A"]);

  server.bots = [renamed];
  server.groups = server.groups.map((group) => ({ ...group, members: [{ botId: "B" }] }));
  await poll();
  expect(latest.bots.map((item) => item.id)).toEqual(["B"]);
  expect(latest.groups).toEqual(server.groups);
});

it("reads a bot of another space there, and clears its mark at once", async () => {
  const away = { ...BOTS[0]!, id: "C", spaceId: "other", unread: true };
  rpc.spaces.list.mockResolvedValue({
    current: { id: "space", bots: BOTS, botSections: [], groups: [] },
    spaces: [
      { id: "space", bots: BOTS, groups: [] },
      { id: "other", bots: [away], groups: [] },
    ],
  });
  await show("A");
  await poll();
  await act(async () => latest.markBotRead("C", "other"));
  expect(rpc.threads.markRead).toHaveBeenLastCalledWith(
    { botId: "C" },
    { context: { spaceId: "other" } },
  );
  expect(latest.spaces[1]?.bots[0]?.unread).toBe(false);
});

it("leaves the open chat unread behind another app, and reads it on coming back", async () => {
  await show("A");
  const mark = () => act(async () => latest.markBotUnreadIfAway("A", "space"));
  await mark();
  expect(rpc.threads.markUnread).not.toHaveBeenCalled();

  vi.mocked(document.hasFocus).mockReturnValue(false);
  rpc.threads.markRead.mockClear();
  await mark();
  expect(rpc.threads.markUnread).toHaveBeenCalledOnce();
  expect(rpc.threads.markRead).not.toHaveBeenCalled();
  vi.mocked(document.hasFocus).mockReturnValue(true);
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(rpc.threads.markRead).toHaveBeenCalledOnce();
});

it("redraws the times on screen each minute when no list changed", async () => {
  vi.useFakeTimers({ now: new Date("2026-01-01T10:00:05Z"), toFake: ["Date"] });
  serve();
  await show("A");
  await poll();
  const drawn = redraws;
  vi.setSystemTime(new Date("2026-01-01T10:01:05Z"));
  await poll();
  expect(redraws).toBe(drawn + 1);
});
