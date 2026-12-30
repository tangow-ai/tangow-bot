import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

import type { HomeCard } from "./home-widgets";
import type { LibraryEntry, LibraryLoads } from "./library";
import {
  ALL_SPACES,
  libraryCardMeta,
  libraryTarget,
  libraryVersion,
  libraryView,
  libraryViewer,
  resolveLibraryFilter,
} from "./library";

function entry(id: string, over: Partial<LibraryEntry> = {}): LibraryEntry {
  return {
    id,
    name: `${id}.md`,
    mimeType: "text/markdown",
    size: 10,
    createdAt: "2026-12-10T09:00:00.000Z",
    botId: "bot-1",
    botName: "Scout",
    groupId: null,
    isWidget: false,
    messageId: `msg-${id}`,
    versions: [{ id: "a", messageId: "m", size: 1, createdAt: "2026-12-14T10:00:00.000Z" }],
    spaceId: "perso",
    ...over,
  } as LibraryEntry;
}

function space(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    bots: [{ id: "bot-1", sectionId: null }],
    groups: [{ id: "chan-1", sectionId: "travel" }],
    botSections: [{ id: "travel", name: "Travel", icon: "suitcase" }],
    ...over,
  } as never;
}

const ok = (...entries: LibraryEntry[]) => ({ status: "ok" as const, entries });

describe("resolveLibraryFilter", () => {
  it("keeps a saved space that still exists and falls back to every space otherwise", () => {
    expect(resolveLibraryFilter("work", ["perso", "work"])).toBe("work");
    expect(resolveLibraryFilter("gone", ["perso", "work"])).toBe(ALL_SPACES);
    expect(resolveLibraryFilter(null, ["perso"])).toBe(ALL_SPACES);
  });
});

const TITLES = { other: "Other", bots: "Bots" };

describe("libraryView", () => {
  const spaces = [space("perso"), space("work")];

  const main: HomeCard = {
    id: "main",
    title: null,
    botName: "Scout",
    spaceId: "perso",
    isDefault: true,
    html: null,
    shown: false,
    open: null,
    versions: [],
  };
  const primaryBot = { botId: "bot-1", spaceId: "perso", name: "Scout" };

  it("only offers ideas until the first widget is visible on an enabled account", () => {
    const rows = (
      widgets: HomeCard[],
      primary: typeof primaryBot | null = primaryBot,
      filter = ALL_SPACES,
    ) => {
      const view = libraryView(filter, spaces, { perso: ok(), work: ok() }, TITLES, {
        widgets,
        primaryBot: primary,
      });
      return view.status === "ready" ? view.items.map((row) => row.type) : [];
    };
    expect(rows([])).toEqual([]);
    expect(rows([{ ...main, shown: true }], primaryBot, "work")).toEqual([]);
    expect(rows([main], null)).toEqual([]);
    expect(rows([main])).toEqual(["title", "ideas"]);
    expect(rows([{ ...main, shown: true }])).toEqual(["title", "shelf"]);
    expect(rows([main, { ...main, isDefault: false, id: "trip" }])).toEqual(["title", "shelf"]);
  });

  it("keeps the server order above files, filters by space and hides an unused default", () => {
    const trip = {
      ...main,
      id: "trip",
      title: "Next train",
      spaceId: "work",
      isDefault: false,
      shown: true,
    };
    const shelf = (filter: string, changes: Partial<HomeCard>) => {
      const view = libraryView(filter, spaces, { perso: ok(entry("a")), work: ok() }, TITLES, {
        primaryBot,
        widgets: [trip, { ...main, ...changes }],
      });
      const row = view.status === "ready" && view.items[1];
      return row && row.type === "shelf" ? row.entries.map((card) => card.id) : [];
    };
    expect(shelf(ALL_SPACES, {})).toEqual(["trip"]);
    expect(shelf(ALL_SPACES, { html: "<div/>" })).toEqual(["trip", "main"]);
    expect(shelf("perso", { shown: true })).toEqual(["main"]);
    expect(shelf("work", { shown: true })).toEqual(["trip"]);
  });

  it("shelves a channel's object by its section, a bot's own under Bots and the rest under Other", () => {
    const loads: LibraryLoads = {
      perso: ok(entry("a", { groupId: "chan-1" }), entry("b"), entry("c", { botId: null })),
    };
    const view = libraryView("perso", spaces, loads, TITLES);
    expect(view.status === "ready" && view.items).toEqual([
      expect.objectContaining({ type: "title", title: "Travel", count: 1, icon: "suitcase" }),
      expect.objectContaining({ type: "shelf", entries: [expect.objectContaining({ id: "a" })] }),
      expect.objectContaining({ type: "title", title: "Other", count: 1, icon: null }),
      expect.objectContaining({ type: "shelf", entries: [expect.objectContaining({ id: "c" })] }),
      expect.objectContaining({ type: "title", title: "Bots", count: 1, icon: null }),
      expect.objectContaining({ type: "shelf", entries: [expect.objectContaining({ id: "b" })] }),
    ]);
  });

  it("names each space once, in order, when every space shows", () => {
    const loads: LibraryLoads = {
      perso: ok(entry("a")),
      work: ok(entry("b", { spaceId: "work" })),
    };
    const view = libraryView(ALL_SPACES, spaces, loads, TITLES);
    const names = view.status === "ready" ? view.items.filter((i) => i.type === "space") : [];
    expect(names.map((i) => i.type === "space" && i.name)).toEqual(["perso", "work"]);
  });

  it("shows one object once when two spaces answered with the same one", () => {
    const loads: LibraryLoads = { perso: ok(entry("a")), work: ok(entry("a")) };
    const view = libraryView(ALL_SPACES, spaces, loads, TITLES);
    const shelved =
      view.status === "ready"
        ? view.items.flatMap((i) => (i.type === "shelf" ? i.entries : []))
        : [];
    expect(shelved.map((e) => e.id)).toEqual(["a"]);
  });

  it("ignores the loads of spaces the filter does not name", () => {
    const loads: LibraryLoads = { perso: ok(entry("old")) };
    expect(libraryView("work", spaces, loads, TITLES)).toEqual({ status: "loading" });
  });

  it("keeps the other spaces on screen when one failed, and says so when all did", () => {
    const partial = libraryView(
      ALL_SPACES,
      spaces,
      { perso: ok(entry("a")), work: { status: "error" } },
      TITLES,
    );
    expect(partial.status === "ready" && partial.items.at(-1)).toMatchObject({
      type: "retry",
      spaceId: "work",
    });
    expect(
      libraryView(
        ALL_SPACES,
        spaces,
        { perso: { status: "error" }, work: { status: "error" } },
        TITLES,
      ),
    ).toEqual({ status: "error" });
  });

  it("is empty only once every space answered with nothing", () => {
    expect(libraryView(ALL_SPACES, spaces, { perso: ok(), work: ok() }, TITLES)).toEqual({
      status: "empty",
    });
    expect(libraryView(ALL_SPACES, spaces, { perso: ok() }, TITLES)).toEqual({
      status: "loading",
    });
  });
});

describe("libraryViewer", () => {
  it("runs a widget whatever its type, and opens the rest by what it is", () => {
    const v = (mimeType: string, isWidget = false) =>
      libraryViewer({ isWidget, mimeType, name: "x" });
    expect(v("text/html", true)).toBe("widget");
    expect(v("image/png")).toBe("image");
    expect(v("text/markdown")).toBe("markdown");
    expect(v("text/csv")).toBe("markdown");
    expect(
      libraryViewer({ isWidget: false, mimeType: "application/octet-stream", name: "rows.csv" }),
    ).toBe("markdown");
    expect(v("application/pdf")).toBe("pdf");
    expect(v("application/zip")).toBe("file");
  });
});

describe("libraryCardMeta", () => {
  const text = { versions: (n: number) => `${n} versions`, date: () => "10 Dec" };
  const v = { id: "a", messageId: "m", size: 1, createdAt: "x" };
  it("prefers versions, then the bot, then the date", () => {
    expect(libraryCardMeta({ versions: [v, v, v], botName: "Scout", createdAt: "x" }, text)).toBe(
      "3 versions",
    );
    expect(libraryCardMeta({ versions: [v], botName: "Scout", createdAt: "x" }, text)).toBe(
      "Scout",
    );
    expect(libraryCardMeta({ versions: [v], botName: null, createdAt: "x" }, text)).toBe("10 Dec");
  });
});

describe("libraryTarget", () => {
  it("reads an object in its own space, through its channel else its bot", () => {
    expect(libraryTarget({ botId: "b", groupId: "g", spaceId: "work" })).toEqual({
      groupId: "g",
      spaceId: "work",
    });
    expect(libraryTarget({ botId: "b", groupId: null, spaceId: "work" })).toEqual({
      botId: "b",
      spaceId: "work",
    });
    expect(libraryTarget({ botId: null, groupId: null, spaceId: "work" })).toBeNull();
  });
});

describe("libraryVersion", () => {
  it("opens the picked version's file and message, keeping the pile's name and bot", () => {
    const pile = entry("new", {
      versions: [
        { id: "new", messageId: "m2", size: 20, createdAt: "2026-12-14T10:00:00.000Z" },
        { id: "old", messageId: "m1", size: 10, createdAt: "2026-12-13T10:00:00.000Z" },
      ],
    });
    expect(libraryVersion(pile, "old")).toMatchObject({
      id: "old",
      messageId: "m1",
      createdAt: "2026-12-13T10:00:00.000Z",
      name: pile.name,
      botName: "Scout",
    });
    expect(libraryVersion(pile, "gone")).toBe(pile);
  });
});
