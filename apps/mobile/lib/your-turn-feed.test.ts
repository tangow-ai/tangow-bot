import type { YourTurnItem } from "@tangow/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rpc } from "./api.js";
import type { Answered, CardItem, Phase } from "./your-turn-feed.js";
import { answerYourTurn, dismissYourTurn, replyYourTurn, visibleItems } from "./your-turn-feed.js";

const card = (entryId: string, createdAt: string) =>
  ({ entryId, createdAt, card: { status: "pending" } }) as unknown as YourTurnItem;
const doneAs = (phase: Phase, ...items: YourTurnItem[]) =>
  new Map<string, Answered>(items.map((item) => [item.entryId, { item, phase }]));

describe("visibleItems", () => {
  it("keeps an answered card once the server stops listing it", () => {
    const a = card("a", "2026-01-01");
    expect(visibleItems([], doneAs("answered", a))).toEqual([a]);
  });

  it("shows the answered version of a card the server still lists", () => {
    const a = card("a", "2026-01-01");
    const answered = { ...a, card: { status: "answered" } } as unknown as YourTurnItem;
    expect(visibleItems([a], doneAs("answered", answered))).toEqual([answered]);
  });

  it("hides a folded card while the server still lists it", () => {
    const a = card("a", "2026-01-01");
    const b = card("b", "2026-01-02");
    expect(visibleItems([a, b], doneAs("gone", a))).toEqual([b]);
  });

  it("orders listed and unlisted cards by creation", () => {
    const early = card("early", "2026-01-01");
    const mid = card("mid", "2026-01-02");
    const late = card("late", "2026-01-03");
    expect(visibleItems([early, late], doneAs("answered", mid)).map((i) => i.entryId)).toEqual([
      "early",
      "mid",
      "late",
    ]);
  });
});

vi.mock("./api.js", () => ({
  captureApiRequestContext: async (spaceId: string) => ({ spaceId }),
  rpc: vi.fn(),
}));

beforeEach(() => vi.mocked(rpc).mockReset());

const inChannel = {
  ...(card("ask", "2026-01-01") as CardItem),
  runId: "run",
  botId: "bot",
  groupId: "channel",
  spaceId: "away",
};

it.each([
  [
    "a card's answer",
    () => answerYourTurn(inChannel, "yes"),
    "threads/answer",
    { runId: "run", messageId: "ask", answer: "yes" },
  ],
  [
    "a question's reply",
    () => replyYourTurn(inChannel, "yes"),
    "threads/send",
    { replyRequestId: "ask", text: "yes" },
  ],
])(
  "reads the item’s own channel before %s can trigger a new unread reply",
  async (_name, send, procedure, sent) => {
    let finishRead!: () => void;
    vi.mocked(rpc).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishRead = resolve;
      }),
    );
    const answering = send();
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledOnce());
    const options = { requestContext: { spaceId: "away" } };
    expect(rpc).toHaveBeenCalledWith("threads/markRead", { groupId: "channel" }, options);
    finishRead();
    await answering;
    expect(rpc).toHaveBeenLastCalledWith(procedure, { groupId: "channel", ...sent }, options);
  },
);

it("takes a question off in its own channel without marking the channel read", async () => {
  await dismissYourTurn(inChannel);
  expect(vi.mocked(rpc).mock.calls).toEqual([
    [
      "threads/dismissQuestion",
      { groupId: "channel", entryId: "ask" },
      { requestContext: { spaceId: "away" } },
    ],
  ]);
});
