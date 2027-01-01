// @vitest-environment jsdom
import type { ThreadEntry, VoiceCatalogEntry } from "@tangow/contracts";
import { ThreadEntrySchema } from "@tangow/contracts";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ThreadState } from "../../lib/thread-events";
import type { Voice } from "./use-voice";

const catalog = vi.hoisted(() => vi.fn());
vi.mock("../../lib/rpc", () => ({ rpc: { voice: { catalog } } }));

import { useVoiceNotice } from "./use-voice-notice";

type Phase = NonNullable<Voice["live"]>["phase"];
type Props = {
  userId: string;
  phase: Phase | null;
  service: string;
  entries: ThreadEntry[];
  shownBot: string;
  historyPage: number;
  detached: boolean;
};
const initial: Props = {
  userId: "person",
  phase: null,
  service: "openai",
  entries: [],
  shownBot: "A",
  historyPage: 0,
  detached: false,
};
let props: Props;
let company: string | undefined;
let root: Root;

function entry(seq: number, type: string, payload: object, runId?: string) {
  const ids = {
    id: `entry-${seq}`,
    seq,
    parentId: `entry-${seq - 1}`,
    ts: "2026-10-01T08:00:00.000Z",
  };
  return ThreadEntrySchema.parse({ ...ids, botId: "A", runId, type, payload });
}
const blocks = [{ kind: "text", text: "Words" }];
const spoken = (seq: number) => entry(seq, "user.message", { blocks, source: "app", voice: true });
const voiceReply = (seq: number) => entry(seq, "bot.text", { blocks, voice: true });
const botText = (seq: number, marks: object) =>
  entry(seq, "assistant.text", { blocks, ...marks }, "run");
const botReply = (seq: number) => botText(seq, {});

function Probe({ userId, phase, service, entries, shownBot, historyPage, detached }: Props) {
  company = useVoiceNotice({
    userId,
    voice: {
      live: phase && { phase, bot: { id: "A" }, detached },
      voiceStatus: { liveProvider: service },
    } as unknown as Voice,
    snapshot: { botId: shownBot, entries } as unknown as ThreadState,
    historyPage,
  });
  return null;
}

async function show(change: Partial<Props>) {
  props = { ...props, ...change };
  await act(async () => root.render(createElement(Probe, props)));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  const live = (name: string, company?: string) => ({ live: { name, company } });
  catalog.mockReset().mockResolvedValue([
    { id: "openai", ...live("ChatGPT", "OpenAI") },
    { id: "gemini", ...live("Google Gemini", "Google") },
    { id: "unnamed", ...live("Its own name") },
  ] as VoiceCatalogEntry[]);
  props = initial;
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it.each([
  ["the voice alone", [spoken(1), voiceReply(2)]],
  ["the bot", [spoken(1), botReply(2)]],
  ["a message the bot sends", [spoken(1), botText(2, { midTurn: true, toPerson: true })]],
])("names the company from the start until %s replies, then never again", async (_, entries) => {
  await show({ phase: "opening" });
  expect(company).toBe("OpenAI");
  await show({ phase: "on", entries: entries.slice(0, 1) });
  expect(company).toBe("OpenAI");
  await show({ entries });
  expect(company).toBeUndefined();
  await show({ phase: null });
  await show({ phase: "opening" });
  expect(company).toBeUndefined();
});

it("comes back once when another service is in effect, and names it when the catalog has no company", async () => {
  await show({ phase: "on" });
  await show({ entries: [spoken(1), voiceReply(2)] });
  await show({ phase: null, service: "unnamed" });
  await show({ phase: "on" });
  expect(company).toBe("Its own name");
  await show({ entries: [...props.entries, spoken(3), voiceReply(4)] });
  await show({ phase: null });
  await show({ phase: "on" });
  expect(company).toBeUndefined();
});

it("leaves with a voice that ends or pauses before any reply, and comes back with the next", async () => {
  for (const phase of [null, "paused"] as const) {
    await show({ phase: "on" });
    expect(company).toBe("OpenAI");
    await show({ phase });
    expect(company).toBeUndefined();
  }
  await show({ phase: "opening" });
  expect(company).toBe("OpenAI");
});

it("keeps naming the service that opened when another is chosen during the voice", async () => {
  await show({ phase: "on" });
  await show({ service: "gemini" });
  expect(company).toBe("OpenAI");
  await show({ entries: [spoken(1), voiceReply(2)] });
  await show({ phase: null });
  await show({ phase: "on" });
  expect(company).toBe("Google");
});

it("waits for an answer to what the person said in this voice", async () => {
  const earlier = [spoken(1), voiceReply(2)];
  await show({ phase: "on", entries: earlier });
  expect(company).toBe("OpenAI");
  const unasked = [...earlier, botReply(3), botReply(4)];
  await show({ entries: unasked });
  expect(company).toBe("OpenAI");
  await show({ entries: [...unasked, spoken(5), botText(6, { midTurn: true })] });
  expect(company).toBe("OpenAI");
});

it("does not take older voice replies for new ones when the thread returns to its end", async () => {
  await show({ phase: "on", entries: [botReply(1)] });
  await show({ entries: [botReply(1), spoken(2), voiceReply(3)], historyPage: 1 });
  expect(company).toBe("OpenAI");
});

it("stays in the conversation of the bot that speaks", async () => {
  await show({ phase: "on" });
  await show({ shownBot: "B", entries: [spoken(1), voiceReply(2)] });
  expect(company).toBeUndefined();
  await show({ shownBot: "A", entries: [] });
  expect(company).toBe("OpenAI");
});

it("stays when the first reply came before the line was on screen", async () => {
  const services = await catalog();
  let answer = () => {};
  catalog.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = () => resolve(services);
    }),
  );
  await show({ phase: "on" });
  await show({ entries: [spoken(1), voiceReply(2)] });
  await act(async () => answer());
  expect(company).toBe("OpenAI");
  await show({ entries: [...props.entries, spoken(3), voiceReply(4)] });
  expect(company).toBeUndefined();
});

it("stays when the first reply came while something hid the conversation", async () => {
  await show({ phase: "on", detached: true });
  await show({ entries: [spoken(1), voiceReply(2)] });
  await show({ detached: false });
  expect(company).toBe("OpenAI");
  await show({ entries: [...props.entries, spoken(3), voiceReply(4)] });
  expect(company).toBeUndefined();
});

it("tells each person who uses the device", async () => {
  await show({ phase: "on" });
  await show({ entries: [spoken(1), voiceReply(2)] });
  await show({ phase: null, userId: "another" });
  await show({ phase: "on" });
  expect(company).toBe("OpenAI");
});

it("asks for the company again next time when it could not be read", async () => {
  catalog.mockRejectedValueOnce(new Error("offline"));
  await show({ phase: "on" });
  await show({ entries: [spoken(1), voiceReply(2)] });
  await show({ phase: null });
  await show({ phase: "on" });
  expect(company).toBe("OpenAI");
});
