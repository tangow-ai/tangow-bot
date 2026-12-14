import type { LibraryArtifact, Space } from "@tangow/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  ALL_SPACES,
  buildLibrary,
  effectiveLibraryFilter,
  readLibraryFilter,
  writeLibraryFilter,
} from "./library";

const object = (id: string, over: Partial<LibraryArtifact> = {}): LibraryArtifact =>
  ({
    id,
    name: id,
    mimeType: "text/markdown",
    size: 1,
    createdAt: "2026-12-14T10:00:00.000Z",
    botId: "bot-a",
    botName: "Ana",
    groupId: null,
    isWidget: false,
    messageId: "m",
    versions: [{ id, messageId: "m", size: 1, createdAt: "2026-12-14T10:00:00.000Z" }],
    ...over,
  }) as LibraryArtifact;

const space = (id: string, over: Partial<Space> = {}): Space =>
  ({
    id,
    name: id,
    bots: [{ id: "bot-a", sectionId: null }],
    groups: [{ id: "group-t", sectionId: "travel" }],
    botSections: [{ id: "travel", name: "Travel" }],
    ...over,
  }) as unknown as Space;

describe("readLibraryFilter", () => {
  const spaces = [space("s1"), space("s2")];
  it("remembers a space, and falls back to every space when it is gone", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
    });
    writeLibraryFilter("u1", "s2");
    const saved = readLibraryFilter("u1");
    expect(effectiveLibraryFilter(saved, spaces)).toBe("s2");
    expect(effectiveLibraryFilter(saved, [space("s1")])).toBe(ALL_SPACES);
    expect(readLibraryFilter("u2")).toBe(ALL_SPACES);
    vi.unstubAllGlobals();
  });
});

describe("buildLibrary", () => {
  const ready = (...artifacts: LibraryArtifact[]) => ({ status: "ready" as const, artifacts });
  it("shelves each space by section and shows an object listed twice once", () => {
    const shared = object("shared");
    const library = buildLibrary([space("s1"), space("s2")], ALL_SPACES, {
      s1: ready(shared, object("trip", { groupId: "group-t", botId: null })),
      s2: ready(shared, object("other")),
    });
    expect(
      library.map((entry) => entry.shelves.map((s) => [s.key, s.bots.map((o) => o.id)])),
    ).toEqual([
      [
        ["section:travel", ["trip"]],
        ["unassigned", ["shared"]],
      ],
      [["unassigned", ["other"]]],
    ]);
    expect(library[1]?.shelves[0]?.bots[0]?.spaceId).toBe("s2");
  });

  it("keeps a failing or pending space apart from the ones that loaded", () => {
    const library = buildLibrary([space("s1"), space("s2"), space("s3")], ALL_SPACES, {
      s1: ready(object("a")),
      s2: { status: "error" },
    });
    expect(library.map((entry) => entry.state)).toEqual(["ready", "error", "loading"]);
  });

  it("shows only the chosen space", () => {
    const library = buildLibrary([space("s1"), space("s2")], "s2", {});
    expect(library.map((entry) => entry.space.id)).toEqual(["s2"]);
  });
});
