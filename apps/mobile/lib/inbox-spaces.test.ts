import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileBot } from "./api";
import { adoptDeletedSpaceFallback, rpc, selectedSpaceId, selectSpace } from "./api";
import type { InboxSpace } from "./inbox-spaces";
import {
  applyCollapsedSections,
  canDeleteInboxSpace,
  removeInboxSpace,
  retryInboxSpaceFallback,
  selectInboxSpace,
  spaceInboxItems,
  unreadConversationCount,
} from "./inbox-spaces";

vi.mock("./api", () => ({
  adoptDeletedSpaceFallback: vi.fn(),
  rpc: vi.fn(),
  selectedSpaceId: vi.fn(),
  selectSpace: vi.fn(),
}));

function space(overrides: Partial<InboxSpace> = {}): InboxSpace {
  return {
    id: "space-work",
    name: "Work",
    isDefault: false,
    hasContent: false,
    canDelete: true,
    bots: [],
    groups: [],
    botSections: [],
    ...overrides,
  };
}

const bot: MobileBot = {
  id: "bot-1",
  name: "Helper",
  preview: "",
  title: "",
  color: "gray",
  shapeSeed: null,
  avatarCharacter: null,
  computerMode: "team",
  notifyOnFinish: true,
  threadId: "thread-1",
  status: "idle",
  sectionId: null,
  archivedAt: null,
  unread: false,
  updatedAt: "2026-01-01T00:00:00.000Z",
  modelProvider: null,
  modelId: null,
  thinkingLevel: null,
  isOwner: true,
};

const group = {
  id: "group-1",
  name: "Planning",
  description: "",
  preview: "",
  pinned: false,
  muted: false,
  sectionId: null,
  archivedAt: null,
  unread: false,
  updatedAt: "2026-01-01T00:00:00.000Z",
  members: [],
  people: [],
  canManage: true,
  leadBotId: null,
};

const researchSection = {
  id: "section-1",
  name: "Research",
  icon: "briefcase",
  position: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("applyCollapsedSections", () => {
  const items = () =>
    spaceInboxItems([
      space({
        botSections: [researchSection],
        bots: [
          { ...bot, sectionId: "section-1", unread: true },
          { ...bot, id: "bot-2" },
        ],
      }),
    ]);

  it("hides a collapsed section's rows and shows the unread they hide", () => {
    const result = applyCollapsedSections(items(), new Set(["space-work:section:section-1"]));
    expect(result.map((item) => (item.type === "bot" ? item.bot.id : item.type))).toEqual([
      "heading",
      "heading",
      "heading",
      "bot-2",
    ]);
    expect(result[1]).toMatchObject({ section: { collapsed: true, hiddenUnread: true } });
    expect(result[2]).toMatchObject({ section: { collapsed: false, hiddenUnread: false } });
  });

  it("changes nothing when nothing is collapsed", () => {
    expect(applyCollapsedSections(items(), new Set()).length).toBe(items().length);
  });
});

describe("spaceInboxItems", () => {
  it("keeps an empty space visible and selectable by its own id", () => {
    const empty = space();
    expect(spaceInboxItems([empty])).toEqual([
      { type: "heading", key: empty.id, title: empty.name, space: empty },
    ]);
  });

  it("keeps the only empty default space visible without offering deletion", () => {
    const personal = space({ isDefault: true, canDelete: true });
    const items = spaceInboxItems([personal]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: "heading", space: personal });
    expect(canDeleteInboxSpace(personal)).toBe(false);
  });

  it("renders space actions once, separate from pinned and named sections", () => {
    const work = space({
      bots: [{ ...bot, sectionId: "section-1" }],
      groups: [{ ...group, pinned: true }],
      botSections: [
        {
          id: "section-1",
          name: "Research",
          icon: "briefcase",
          position: 0,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });
    const headings = spaceInboxItems([work]).filter((item) => item.type === "heading");
    expect(headings.map((item) => item.title)).toEqual(["Work", "Pinned", "Research"]);
    expect(headings.filter((item) => item.space)).toEqual([
      { type: "heading", key: work.id, title: work.name, space: work },
    ]);
  });

  it("never files a bot under Pinned, even when an older server still marks it pinned", () => {
    const olderServerBot = { ...bot, pinned: true } as MobileBot;
    const headings = spaceInboxItems([space({ bots: [olderServerBot] })]).filter(
      (item) => item.type === "heading",
    );
    expect(headings.map((item) => item.title)).toEqual(["Work"]);
  });

  it("keeps populated default-space chrome minimal and retains group rows", () => {
    const items = spaceInboxItems([space({ isDefault: true, bots: [bot], groups: [group] })]);
    expect(items.map((item) => item.type)).toEqual(["bot", "group"]);
  });

  it("keeps empty spaces beside a populated space", () => {
    const personal = space({ id: "personal", isDefault: true, bots: [bot] });
    expect(spaceInboxItems([personal, space()]).map((item) => item.type)).toEqual([
      "heading",
      "bot",
      "heading",
    ]);
  });

  it("leaves the primary bot out of the list", () => {
    const chief = { ...bot, id: "chief", name: "Chief" };
    const personal = space({ id: "personal", isDefault: true, bots: [bot, chief] });
    const items = spaceInboxItems([space(), personal], "chief");
    expect(items.map((item) => (item.type === "bot" ? item.bot.id : item.type))).toEqual([
      "heading",
      "heading",
      "bot-1",
    ]);
  });

  it("keeps an empty named section as a header of its own", () => {
    const work = space({ botSections: [researchSection], bots: [bot] });
    const headings = spaceInboxItems([work]).filter((item) => item.type === "heading");
    expect(headings.map((item) => item.title)).toEqual(["Work", "Research", "Unassigned"]);
    expect(headings[1]).toMatchObject({
      section: { zone: "named", id: "section-1", icon: "briefcase", spaceId: "space-work" },
    });
  });

  it("tags the zones without an object", () => {
    const work = space({
      botSections: [researchSection],
      bots: [bot],
      groups: [{ ...group, pinned: true }],
    });
    const zones = spaceInboxItems([work])
      .filter((item) => item.type === "heading" && item.section)
      .map((item) => item.type === "heading" && item.section?.zone);
    expect(zones).toEqual(["pinned", "named", "unassigned"]);
  });

  it.each([undefined, false])("hides deletion unless ownership is explicit (%s)", (canDelete) => {
    expect(canDeleteInboxSpace(space({ canDelete }))).toBe(false);
  });

  it("offers deletion for an explicitly authorized empty non-default space", () => {
    expect(canDeleteInboxSpace(space())).toBe(true);
  });

  it("hides deletion while a space still has content", () => {
    expect(canDeleteInboxSpace(space({ hasContent: true }))).toBe(false);
  });
});

describe("removeInboxSpace", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(selectedSpaceId).mockReturnValue("space-work");
    vi.mocked(rpc).mockResolvedValue({ ok: true, activeSpaceId: "personal" });
    vi.mocked(selectSpace).mockResolvedValue(true);
    vi.mocked(adoptDeletedSpaceFallback).mockResolvedValue(true);
  });

  it("awaits saving the server fallback before refreshing a deleted current space", async () => {
    let finishSelection!: (saved: boolean) => void;
    vi.mocked(selectSpace).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishSelection = resolve;
        }),
    );
    const refresh = vi.fn(async () => undefined);
    const removing = removeInboxSpace("space-work", refresh);
    await vi.waitFor(() => expect(selectSpace).toHaveBeenCalledWith("personal"));
    expect(refresh).not.toHaveBeenCalled();
    finishSelection(true);
    await expect(removing).resolves.toBeNull();
    expect(rpc).toHaveBeenCalledWith("spaces/remove", { spaceId: "space-work" });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("keeps the selection when deleting another space", async () => {
    vi.mocked(selectedSpaceId).mockReturnValue("personal");
    const refresh = vi.fn(async () => undefined);
    await expect(removeInboxSpace("space-work", refresh)).resolves.toBeNull();
    expect(selectSpace).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("adopts and refreshes the server fallback when direct persistence fails", async () => {
    vi.mocked(selectSpace).mockResolvedValue(false);
    const refresh = vi.fn(async () => undefined);
    await expect(removeInboxSpace("space-work", refresh)).resolves.toBeNull();
    expect(adoptDeletedSpaceFallback).toHaveBeenCalledWith("personal");
    expect(refresh).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("retains a retry when neither fallback recovery write is durable", async () => {
    vi.mocked(selectSpace).mockResolvedValue(false);
    vi.mocked(adoptDeletedSpaceFallback).mockResolvedValue(false);
    const refresh = vi.fn(async () => undefined);
    const recoveryId = await removeInboxSpace("space-work", refresh);
    expect(recoveryId).toBe("personal");
    expect(refresh).toHaveBeenCalledOnce();
    vi.mocked(adoptDeletedSpaceFallback).mockResolvedValue(true);
    await expect(retryInboxSpaceFallback(recoveryId!, refresh)).resolves.toBe(true);
    expect(adoptDeletedSpaceFallback).toHaveBeenCalledTimes(2);
    expect(adoptDeletedSpaceFallback).toHaveBeenLastCalledWith("personal");
    expect(selectSpace).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("keeps the retry visible when fallback persistence still fails", async () => {
    vi.mocked(adoptDeletedSpaceFallback).mockResolvedValue(false);
    const refresh = vi.fn(async () => undefined);
    await expect(retryInboxSpaceFallback("personal", refresh)).resolves.toBe(false);
    expect(refresh).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("selects an empty inbox without creating a bot or starting onboarding", async () => {
    const refresh = vi.fn(async () => undefined);
    await expect(selectInboxSpace("space-work", refresh)).resolves.toBe(true);
    expect(selectSpace).toHaveBeenCalledWith("space-work");
    expect(refresh).toHaveBeenCalledOnce();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not refresh when selecting an empty space fails", async () => {
    vi.mocked(selectSpace).mockResolvedValue(false);
    const refresh = vi.fn(async () => undefined);
    await expect(selectInboxSpace("space-work", refresh)).resolves.toBe(false);
    expect(refresh).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("also adopts the fallback when native selection throws", async () => {
    vi.mocked(selectSpace).mockRejectedValue(new Error("storage unavailable"));
    const refresh = vi.fn(async () => undefined);
    await expect(removeInboxSpace("space-work", refresh)).resolves.toBeNull();
    expect(adoptDeletedSpaceFallback).toHaveBeenCalledWith("personal");
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("leaves selection and inbox unchanged when deletion is rejected", async () => {
    vi.mocked(rpc).mockRejectedValue(new Error("Space is not empty"));
    const refresh = vi.fn(async () => undefined);
    await expect(removeInboxSpace("space-work", refresh)).rejects.toThrow("Space is not empty");
    expect(selectSpace).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("unreadConversationCount", () => {
  it("adds up unread agents and groups across every space", () => {
    expect(
      unreadConversationCount([
        { bots: [{ unread: true }, { unread: false }], groups: [{ unread: true }] },
        { bots: [], groups: [{ unread: false }] },
        { bots: [{ unread: true }], groups: [] },
      ]),
    ).toBe(3);
    expect(unreadConversationCount([])).toBe(0);
  });
});
