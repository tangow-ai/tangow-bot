import { describe, expect, it, vi } from "vitest";

import {
  appendConnectorIntent,
  buildComposerMentionOptions,
  connectorIntentLine,
  loadMentionRoutines,
  mentionChipKey,
  partitionComposerMentions,
  resolveComposerSendPlan,
  routineScheduleSubtitle,
  stripMentionKinds,
  stripMentionToken,
  toThreadMentionPayload,
} from "./composer-mentions.js";

describe("buildComposerMentionOptions", () => {
  it("lists bots groups routines connectors and everyone", () => {
    const options = buildComposerMentionOptions({
      query: "",
      includeEveryone: true,
      bots: [{ id: "b1", name: "Chief", color: "#111" }],
      groups: [{ id: "g1", name: "Planning", botIds: ["b1"] }],
      routines: [
        { id: "r1", name: "Daily digest", crons: ["0 9 * * 1-5"], botId: "b1", botName: "Chief" },
      ],
      connectors: [
        { id: "c1", name: "Gmail", authStatus: "connected", connectionId: "c1" },
        { id: "catalog:stripe", name: "Stripe", authStatus: "needs_auth" },
      ],
    });
    expect(options.map((option) => option.kind)).toEqual([
      "everyone",
      "bot",
      "group",
      "routine",
      "connector",
      "connector",
    ]);
    expect(options.find((option) => option.kind === "bot")?.subtitle).toBe("Bot");
    expect(options.find((option) => option.name === "Gmail")?.subtitle).toBe("Connected");
    expect(options.find((option) => option.name === "Stripe")?.subtitle).toBe("Needs auth");
    expect(options.find((option) => option.kind === "routine")?.subtitle).toMatch(/Weekdays/i);
  });

  it("disambiguates same-name routines with bot name", () => {
    const options = buildComposerMentionOptions({
      query: "daily",
      bots: [],
      groups: [],
      routines: [
        { id: "r1", name: "Daily", crons: ["0 9 * * *"], botId: "b1", botName: "Chief" },
        { id: "r2", name: "Daily", crons: ["0 10 * * *"], botId: "b2", botName: "Writer" },
      ],
      connectors: [],
    });
    expect(options).toHaveLength(2);
    expect(options[0]?.subtitle).toContain("Chief");
    expect(options[1]?.subtitle).toContain("Writer");
    expect(mentionChipKey(options[0]!)).toBe("routine:r1");
    expect(mentionChipKey(options[1]!)).toBe("routine:r2");
  });

  it("skips the current group", () => {
    const options = buildComposerMentionOptions({
      query: "",
      currentGroupId: "g1",
      bots: [],
      groups: [
        { id: "g1", name: "Here", botIds: [] },
        { id: "g2", name: "Elsewhere", botIds: [] },
      ],
      routines: [],
      connectors: [],
    });
    expect(options.map((option) => option.id)).toEqual(["g2"]);
  });

  it("offers only the current bot's groups in its thread", () => {
    const options = buildComposerMentionOptions({
      query: "",
      currentBotId: "b1",
      bots: [],
      groups: [
        { id: "g1", name: "Joined", botIds: ["b1", "b2"] },
        { id: "g2", name: "Other", botIds: ["b2"] },
      ],
      routines: [],
      connectors: [],
    });
    expect(options.map((option) => option.id)).toEqual(["g1"]);
  });

  it("filters by query before applying limit so later kinds stay reachable", () => {
    const bots = Array.from({ length: 40 }, (_, index) => ({
      id: `b${index}`,
      name: `Bot${index}`,
    }));
    const options = buildComposerMentionOptions({
      query: "gmail",
      bots,
      groups: [],
      routines: [],
      connectors: [
        { id: "c1", name: "Gmail", authStatus: "connected", connectionId: "c1" },
        { id: "c2", name: "Granola", authStatus: "needs_auth" },
      ],
      limit: 10,
    });
    expect(options.map((option) => option.name)).toEqual(["Gmail"]);
  });

  it("returns the full catalog when limit is omitted", () => {
    const bots = Array.from({ length: 80 }, (_, index) => ({
      id: `b${index}`,
      name: `Bot${index}`,
    }));
    const options = buildComposerMentionOptions({
      query: "",
      bots,
      groups: [],
      routines: [],
      connectors: [{ id: "c1", name: "Gmail", authStatus: "connected", connectionId: "c1" }],
    });
    expect(options).toHaveLength(81);
    expect(options.at(-1)?.name).toBe("Gmail");
  });
});

describe("resolveComposerSendPlan", () => {
  it("keeps a chip-only @Group in the current thread as a mention", () => {
    const plan = resolveComposerSendPlan({
      text: "@Planning",
      mentions: [{ kind: "group", id: "g1", name: "Planning" }],
      hasAttachments: false,
    });
    expect(plan.shouldSend).toBe(true);
    expect(plan.trimmed).toBe("@Planning");
    expect(plan.mentionPayload).toEqual([{ kind: "group", id: "g1" }]);
  });

  it("runs routines and still sends the group reference", () => {
    const plan = resolveComposerSendPlan({
      text: "@Planning @Digest",
      mentions: [
        { kind: "group", id: "g1", name: "Planning" },
        { kind: "routine", id: "r1", name: "Digest" },
      ],
      hasAttachments: false,
    });
    expect(plan.routineIds).toEqual(["r1"]);
    expect(plan.shouldRunRoutines).toBe(true);
    expect(plan.shouldSend).toBe(true);
    expect(plan.trimmed).toBe("@Planning");
    expect(plan.mentionPayload).toEqual([{ kind: "group", id: "g1" }]);
  });
});

describe("partition and payload", () => {
  it("partitions typed mentions", () => {
    const parts = partitionComposerMentions([
      { kind: "bot", id: "b1", name: "Chief" },
      { kind: "group", id: "g1", name: "Planning" },
      { kind: "routine", id: "r1", name: "Digest" },
      { kind: "connector", id: "c1", name: "Gmail", authStatus: "connected", connectionId: "c1" },
      { kind: "everyone", id: "everyone", name: "everyone" },
    ]);
    expect(parts.bots).toHaveLength(1);
    expect(parts.groups).toHaveLength(1);
    expect(parts.routines).toHaveLength(1);
    expect(parts.connectors).toHaveLength(1);
    expect(parts.everyone).toBe(true);
  });

  it("omits needs-auth catalog connectors from API payload", () => {
    expect(
      toThreadMentionPayload([
        { kind: "bot", id: "b1", name: "Chief" },
        {
          kind: "connector",
          id: "catalog:stripe",
          name: "Stripe",
          authStatus: "needs_auth",
        },
        {
          kind: "connector",
          id: "c1",
          name: "Gmail",
          authStatus: "connected",
          connectionId: "c1",
        },
      ]),
    ).toEqual([
      { kind: "bot", id: "b1" },
      { kind: "connector", id: "c1" },
    ]);
  });
});

describe("strip and connector intent", () => {
  it("strips selected mention kinds from prompt text", () => {
    expect(
      stripMentionKinds(
        "@Planning @Chief check this",
        [
          { kind: "group", name: "Planning" },
          { kind: "bot", name: "Chief" },
        ],
        ["group"],
      ),
    ).toBe("@Chief check this");
  });

  it("strips multi-word mention tokens", () => {
    expect(stripMentionToken("Ask @Draft team please", "Draft team")).toBe("Ask please");
  });

  it("preserves newlines when stripping mention tokens", () => {
    expect(stripMentionToken("@Planning\n\nline two", "Planning")).toBe("line two");
    expect(stripMentionToken("one\n@Planning\ntwo", "Planning")).toBe("one\n\ntwo");
  });

  it("builds connector intent lines", () => {
    expect(connectorIntentLine(["Gmail", "Stripe"])).toBe(
      "Use these connectors if relevant: Gmail, Stripe.",
    );
    expect(appendConnectorIntent("check inbox", ["Gmail"])).toBe(
      "check inbox\n\nUse these connectors if relevant: Gmail.",
    );
    expect(appendConnectorIntent("", ["Gmail"])).toBe("Use these connectors if relevant: Gmail.");
  });

  it("formats routine subtitles", () => {
    expect(routineScheduleSubtitle(["0 9 * * 1-5"])).toMatch(/Weekdays/i);
    expect(routineScheduleSubtitle(["0 9 * * 1-5"], "Chief")).toContain("Chief");
  });
});

describe("loadMentionRoutines", () => {
  const bots = [
    { id: "b2", name: "Researcher" },
    { id: "b1", name: "Chief" },
    { id: "shared", name: "Shared" },
  ];
  const stored = [
    { id: "r1", botId: "b1" },
    { id: "r2", botId: "b2" },
    { id: "r3", botId: "b1" },
  ];
  const named = [
    { id: "r2", botId: "b2", botName: "Researcher" },
    { id: "r1", botId: "b1", botName: "Chief" },
    { id: "r3", botId: "b1", botName: "Chief" },
  ];

  it("reads every bot's routines in one call, in the order of the bots", async () => {
    const list = vi.fn(async () => stored);
    expect(await loadMentionRoutines(bots, list)).toEqual(named);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("asks a server that needs a bot for each one, without those it refuses", async () => {
    const list = async ({ botId }: { botId?: string }) => {
      if (botId === undefined) throw new Error("Input validation failed");
      if (botId === "shared") throw new Error("Not found");
      return stored.filter((routine) => routine.botId === botId);
    };
    expect(await loadMentionRoutines(bots, list)).toEqual(named);
  });

  it("does not turn a lost connection into a call per bot", async () => {
    const list = vi.fn(async () => Promise.reject(new TypeError("Failed to fetch")));
    expect(await loadMentionRoutines(bots, list)).toEqual([]);
    expect(list).toHaveBeenCalledTimes(1);
  });
});
