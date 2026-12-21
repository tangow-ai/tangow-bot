// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}));
vi.mock("../../lib/rpc", () => ({ selectedSpaceId: () => null, selectSpace: () => true }));

import type { Roster } from "./use-roster";
import { useSidebarState } from "./use-sidebar-state";

const bot = (id: string, spaceId: string) => ({
  id,
  spaceId,
  name: id,
  sectionId: null as string | null,
  unread: false,
});
const space = (id: string, bots: ReturnType<typeof bot>[]) => ({
  id,
  name: id,
  isDefault: id === "personal",
  hasContent: true,
  bots,
  groups: [],
  botSections: [],
  externalConversations: [],
  directMessages: { position: null, hidden: false },
});

it("puts the primary bot alone above every space, wherever it lives", async () => {
  const teamBots = [bot("Team bot", "team")];
  const roster = {
    bootstrapMe: { userId: "ana", spaceId: "team", primaryBotId: "Chief" },
    bots: teamBots,
    groups: [],
    botSections: [],
    spaces: [
      space("personal", [bot("Chief", "personal"), bot("Personal bot", "personal")]),
      space("team", teamBots),
    ],
    switchSpace: vi.fn(),
  } as unknown as Roster;
  let state: ReturnType<typeof useSidebarState> | undefined;
  function Sidebar() {
    state = useSidebarState({ userId: "ana", roster, navigate: vi.fn() });
    return null;
  }

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Sidebar)));

  expect(state?.primaryBot?.id).toBe("Chief");
  expect(state?.sidebarGroups.flatMap((group) => group.bots.map((item) => item.chat.id))).toEqual([
    "Personal bot",
    "Team bot",
  ]);
  expect(state?.sidebarGroups.map((group) => [group.spaceId, group.title])).toEqual([
    ["personal", "Direct messages"],
    ["team", "Direct messages"],
  ]);
  // Each space's Direct messages heading keeps its object, even though its key now names the space.
  expect(state?.sidebarGroups.map((group) => group.isBotsZone)).toEqual([true, true]);
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("keeps hidden Direct messages for search but does not draw them once a section shows", async () => {
  const filed = { ...bot("Filed", "team"), sectionId: "work" };
  const loose = bot("Loose", "team");
  const sections = [{ id: "work", name: "Work", icon: "bulb" }];
  const roster = {
    bootstrapMe: { userId: "ana", spaceId: "team", primaryBotId: null },
    bots: [filed, loose],
    groups: [],
    botSections: sections,
    spaces: [
      {
        ...space("team", [filed, loose]),
        botSections: sections,
        directMessages: { position: 0, hidden: true },
      },
    ],
    switchSpace: vi.fn(),
  } as unknown as Roster;
  let state: ReturnType<typeof useSidebarState> | undefined;
  function Sidebar() {
    state = useSidebarState({ userId: "ana", roster, navigate: vi.fn() });
    return null;
  }

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Sidebar)));

  expect(state?.sidebarGroups.map((group) => [group.key, group.hidden])).toEqual([
    ["bots", true],
    ["section:work", false],
  ]);
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
