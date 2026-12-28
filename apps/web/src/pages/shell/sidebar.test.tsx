// @vitest-environment jsdom
import type { Bot } from "@tangow/contracts";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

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
vi.mock("../../lib/rpc", () => ({ rpc: {}, clearSpaceSelection: vi.fn() }));
vi.mock("../../lib/auth", () => ({ authClient: {} }));

import { BotsSidebar } from "./sidebar";

const ARCHIVED = {
  id: "bot-9",
  spaceId: "space-1",
  name: "Scout",
  color: "#3BC9A0",
  shapeSeed: null,
  status: "idle",
  archivedAt: "2026-10-01T08:00:00.000Z",
} as unknown as Bot;

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: false,
    media,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function renderSidebar(overrides: Partial<ComponentProps<typeof BotsSidebar>> = {}) {
  const ref = { current: null };
  const props = {
    allSpaces: false,
    setAllSpacesPref: vi.fn(),
    botsSidebarCollapsed: false,
    mobileSidebarOpen: true,
    createMenuOpen: false,
    setCreateMenuOpen: vi.fn(),
    bots: [],
    setPanel: vi.fn(),
    navigate: vi.fn(),
    setNewSpaceOpen: vi.fn(),
    setPickerInfoTopic: vi.fn(),
    primaryBot: undefined,
    sidebarGroups: [],
    collapsedSidebarSections: new Set<string>(),
    openSpaceChat: vi.fn(),
    toggleSidebarSection: vi.fn(),
    rosterLoaded: true,
    shownSpaceId: "",
    onSelectSpace: vi.fn(),
    setDeleteSpaceTarget: vi.fn(),
    sectionMenuAnchor: ref,
    setSectionMenu: vi.fn(),
    botSections: [],
    spaces: [],
    reorderRosterBot: vi.fn(),
    moveChatToSection: vi.fn(),
    reorderSections: vi.fn(),
    bootstrapMe: null,
    botMenuAnchor: ref,
    setBotMenu: vi.fn(),
    inGroup: false,
    active: undefined,
    activeGroup: undefined,
    initials: "AO",
    userImage: null,
    archivedBots: [ARCHIVED],
    archivedGroups: [],
    archivedOpen: true,
    setArchivedOpen: vi.fn(),
    refreshBots: vi.fn(),
    setDeleteTarget: vi.fn(),
    onOpenArchivedBot: vi.fn(),
    onRestoreBot: vi.fn(),
    setDeleteGroupTarget: vi.fn(),
    setLeaveGroupTarget: vi.fn(),
    setCustomizeOpen: vi.fn(),
    menuOpen: false,
    setMenuOpen: vi.fn(),
    userName: "Archive Owner",
    openSettings: vi.fn(),
    openSearch: vi.fn(),
    rail: {
      tab: "home",
      thumb: "home",
      primaryOpen: false,
      homeDot: false,
      yourTurnCount: 0,
      onCommand: vi.fn(),
    },
  } satisfies ComponentProps<typeof BotsSidebar>;
  act(() => root.render(<BotsSidebar {...props} {...overrides} />));
  return props;
}

it("opens an archived bot's page from its row", () => {
  const props = renderSidebar();
  const row = container.querySelector<HTMLButtonElement>('[data-testid="archived-bot-open"]')!;
  expect(row.textContent).toBe("Scout");

  act(() => row.click());

  expect(props.onOpenArchivedBot.mock.calls).toEqual([["bot-9"]]);
  expect(props.onRestoreBot).not.toHaveBeenCalled();
});

it("restores an archived bot from its row without opening its page", () => {
  const props = renderSidebar();
  const restore = container.querySelector<HTMLButtonElement>('button[aria-label="Restore Scout"]')!;

  act(() => restore.click());

  expect(props.onRestoreBot.mock.calls).toEqual([["bot-9"]]);
  expect(props.onOpenArchivedBot).not.toHaveBeenCalled();
});

it("leaves a bot waiting on the person to Your turn: one line, its avatar at rest", () => {
  const waiting = {
    ...ARCHIVED,
    id: "bot-1",
    name: "Maya",
    status: "waiting_input",
    archivedAt: null,
    title: "Which city should I use?",
    preview: "Which city should I use?",
  } as unknown as Bot;
  renderSidebar({
    archivedBots: [],
    sidebarGroups: [
      {
        key: "space-1",
        title: null,
        bots: [{ kind: "bot", chat: waiting, sectionId: null }],
        sectionId: null,
        spaceId: "space-1",
      },
    ],
  });
  const row = container.querySelector<HTMLButtonElement>('[data-roster-bot-id="bot-1"]')!;
  expect(row.querySelector("[data-roster-bot-name]")?.textContent).toBe("Maya");
  expect(row.textContent).not.toContain("Which city");
  expect(row.querySelector("[data-working]")?.getAttribute("data-working")).toBe("false");
});

it("says a running bot's state after its name, which its avatar shows only by moving", () => {
  const working = {
    ...ARCHIVED,
    id: "bot-1",
    name: "Maya",
    status: "running",
    archivedAt: null,
  } as unknown as Bot;
  renderSidebar({
    archivedBots: [],
    sidebarGroups: [
      {
        key: "space-1",
        title: null,
        bots: [{ kind: "bot", chat: working, sectionId: null }],
        sectionId: null,
        spaceId: "space-1",
      },
    ],
  });
  const row = container.querySelector<HTMLButtonElement>('[data-roster-bot-id="bot-1"]')!;
  expect(row.textContent).toContain("Maya, Running");
});

it("floats on the chrome glass at desktop width and sits on the page as the phone bot list", () => {
  const paneClass = () =>
    container.querySelector('[data-testid="bots-sidebar-pane"]')?.className.split(" ") ?? [];
  renderSidebar();
  expect(paneClass()).toContain("bg-background");

  act(() => root.unmount());
  root = createRoot(container);
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: media === "(min-width: 768px)",
    media,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  renderSidebar({ mobileSidebarOpen: false });
  expect(paneClass()).toContain("rk-glass-chrome");
  expect(paneClass()).not.toContain("bg-background");
});

it("shows each real section's object before its name, and none on the other zones", () => {
  const group = (key: string, title: string | null, sectionId: string | null) => ({
    key,
    title,
    bots: [],
    sectionId,
    spaceId: "space-1",
  });
  const section = (id: string, icon: string) =>
    ({ id, name: id, icon, position: 0, createdAt: "", updatedAt: "" }) as const;
  renderSidebar({
    archivedBots: [],
    bootstrapMe: { spaceId: "space-1" } as never,
    botSections: [section("s1", "bulb"), section("s2", "from-a-newer-server")],
    sidebarGroups: [
      group("pinned", "Pinned", null),
      group("s1", "Planning", "s1"),
      group("s2", "Travel", "s2"),
      group("unassigned", "Unassigned", null),
    ],
  });

  const source = (key: string) =>
    container.querySelector(`[data-sidebar-group="${key}"] img`)?.getAttribute("src") ?? null;
  expect(source("s1")).toMatch(/bulb\.webp$/);
  expect(source("s2")).toMatch(/briefcase\.webp$/);
  expect(source("pinned")).toBeNull();
  expect(source("unassigned")).toBeNull();
  expect(
    container
      .querySelector<HTMLButtonElement>('[data-sidebar-group="s1"] button')
      ?.getAttribute("aria-label"),
  ).toBe("Collapse Planning");
});

it("shows only the active space's chats under a switcher named after it, with 2+ spaces", () => {
  const bot = (id: string, spaceId: string) =>
    ({ kind: "bot", chat: { id, spaceId, name: id }, sectionId: null }) as never;
  const group = (spaceId: string) => ({
    key: `space:${spaceId}:default`,
    title: null,
    bots: [bot(`${spaceId}-bot`, spaceId)],
    sectionId: null,
    spaceId,
  });
  renderSidebar({
    bootstrapMe: { spaceId: "b" } as never,
    shownSpaceId: "b",
    spaces: [
      { id: "a", name: "Alpha" },
      { id: "b", name: "Beta" },
    ] as never,
    sidebarGroups: [group("a"), group("b")],
  });

  const names = [...container.querySelectorAll("[data-roster-bot-id]")].map((row) =>
    row.getAttribute("data-roster-bot-id"),
  );
  expect(names).toEqual(["b-bot"]);
  expect(
    container.querySelector('[data-testid="space-switcher"]')?.getAttribute("aria-label"),
  ).toBe("Beta, switch space");
  expect(container.querySelector('[data-testid="column-create-bot"]')).toBeNull();
});

it("lists every space under its own name in All spaces, and moves only the active space's chats", async () => {
  const bot = (id: string, spaceId: string, unread = false) =>
    ({ kind: "bot", chat: { id, spaceId, name: id, unread }, sectionId: null }) as never;
  const group = (spaceId: string, unread = false) => ({
    key: `space:${spaceId}:default`,
    title: null,
    bots: [bot(`${spaceId}-bot`, spaceId, unread)],
    sectionId: null,
    spaceId,
  });
  const base = {
    allSpaces: true,
    bootstrapMe: { spaceId: "b" } as never,
    shownSpaceId: "b",
    spaces: [
      { id: "a", name: "Alpha" },
      { id: "b", name: "Beta" },
    ] as never,
    sidebarGroups: [group("a", true), group("b")],
  };
  const props = renderSidebar(base);

  const rows = [...container.querySelectorAll<HTMLElement>("[data-roster-bot-id]")];
  expect(rows.map((row) => [row.dataset.rosterBotId, row.draggable])).toEqual([
    ["a-bot", false],
    ["b-bot", true],
  ]);
  const switcher = container.querySelector<HTMLElement>('[data-testid="space-switcher"]')!;
  expect(switcher.getAttribute("aria-label")).toBe("All spaces, switch space");
  // Every space keeps its dot, and All spaces has the last one.
  const dots = [...container.querySelectorAll<HTMLElement>("[data-space-dot]")];
  expect(dots.map((dot) => [dot.ariaLabel, dot.getAttribute("aria-current")])).toEqual([
    ["Alpha", null],
    ["Beta", null],
    ["All spaces", "true"],
  ]);

  // A click on a space's name folds it; folded, it says something new waits in it.
  const title = (name: string) =>
    [...container.querySelectorAll<HTMLElement>("[data-space-block] > button")].find((button) =>
      button.textContent?.startsWith(name),
    )!;
  act(() => title("Alpha").click());
  expect(props.toggleSidebarSection.mock.calls).toEqual([["space:a"]]);
  const folded = renderSidebar({ ...base, collapsedSidebarSections: new Set(["space:a"]) });
  expect(title("Alpha").getAttribute("aria-expanded")).toBe("false");
  expect(title("Alpha").textContent).toContain("(unread)");
  expect(container.querySelector('[data-roster-bot-id="a-bot"]')).toBeNull();

  // Picking a space in the menu leaves All spaces for it.
  await act(async () => {
    switcher.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    switcher.click();
  });
  const alpha = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find((item) =>
    item.textContent?.startsWith("Alpha"),
  )!;
  await act(async () => alpha.click());
  expect(folded.setAllSpacesPref.mock.calls).toEqual([[false]]);
  expect(folded.onSelectSpace.mock.calls).toEqual([["a"]]);
});

it("offers to create a bot in a space with no conversation", () => {
  const props = renderSidebar({ sidebarGroups: [], rosterLoaded: true });
  const row = container.querySelector<HTMLButtonElement>('[data-testid="column-create-bot"]')!;

  act(() => row.click());

  expect(props.setPanel.mock.calls).toEqual([["create"]]);
});
