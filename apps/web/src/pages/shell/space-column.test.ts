import { expect, it } from "vitest";
import type { SidebarGroup } from "./layout";
import {
  columnGroups,
  resolveSpaceRoute,
  spaceChatPaths,
  spaceHasUnread,
  spaceOfRoute,
} from "./space-column";

const item = (kind: "bot" | "group", id: string, unread = false) =>
  ({ kind, chat: { id, unread }, sectionId: null }) as never;
const group = (spaceId: string, ...bots: SidebarGroup["bots"]): SidebarGroup => ({
  key: `space:${spaceId}:${bots.length}`,
  title: null,
  bots,
  sectionId: null,
  spaceId,
});
const groups = [
  group("a", item("bot", "a1"), item("group", "a2")),
  group("b", item("bot", "b1", true)),
  group("a", item("bot", "a3")),
];

it("keeps only the active space's sections, in order, and everything without one", () => {
  expect(columnGroups(groups, "a")).toEqual([groups[0], groups[2]]);
  expect(spaceChatPaths(groups, "a")).toEqual(["/app/a1", "/app/g/a2", "/app/a3"]);
  expect(columnGroups(groups, undefined)).toBe(groups);
});

it("flags a space unread from its own conversations only", () => {
  expect(spaceHasUnread(groups, "a")).toBe(false);
  expect(spaceHasUnread(groups, "b")).toBe(true);
  expect(spaceHasUnread(groups, "c")).toBe(false);
});

it("finds the space a route belongs to", () => {
  expect(spaceOfRoute(groups, "/app/g/a2")).toBe("a");
  expect(spaceOfRoute(groups, "/app/b1")).toBe("b");
  expect(spaceOfRoute(groups, "/app/gone")).toBeUndefined();
});

it("opens the saved route while it exists, else the first conversation, else /app", () => {
  const paths = ["/app/a1", "/app/g/a2"];
  expect(resolveSpaceRoute("/app/g/a2", paths)).toBe("/app/g/a2");
  expect(resolveSpaceRoute("/app/deleted", paths)).toBe("/app/a1");
  expect(resolveSpaceRoute(null, paths)).toBe("/app/a1");
  expect(resolveSpaceRoute("/app/a1", [])).toBe("/app");
});
