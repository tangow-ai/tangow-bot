import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai";
import type { AgentRunRequest } from "@tangow/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { streamRunModel } from "./pi-run-model.js";

const MODEL_ID = "claude-sonnet-4-5";
const API_KEY = { provider: "anthropic", id: MODEL_ID, apiKey: "sk-ant-api-fixture" };
const SHORT = { type: "ephemeral" };
const tools = [{ name: "lookup", description: "Look up.", parameters: { type: "object" } }];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const user = (content: Extract<Message, { role: "user" }>["content"]): Message => ({
  role: "user",
  content,
  timestamp: 0,
});
const assistant = (content: AssistantMessage["content"]): Message => ({
  role: "assistant",
  content,
  api: "anthropic-messages",
  provider: "anthropic",
  model: MODEL_ID,
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
  stopReason: content.some((block) => block.type === "toolCall") ? "toolUse" : "stop",
  timestamp: 0,
});
const text = (value: string) => ({ type: "text" as const, text: value });
const call = (id: string) => ({ type: "toolCall" as const, id, name: "lookup", arguments: {} });
const result = (id: string): Message => ({
  role: "toolResult",
  toolCallId: id,
  toolName: "lookup",
  content: [text(`result ${id}`)],
  isError: false,
  timestamp: 0,
});
const thinking = { type: "thinking" as const, thinking: "Hm.", thinkingSignature: "signature" };
const prompt = user([text("prompt")]);

type Block = { type: string; text?: string; cache_control?: unknown };
type Body = {
  tools?: Block[];
  system?: Block[];
  messages: { role: string; content: string | Block[] }[];
};

/** The request body sent for one call. */
async function sent(model: AgentRunRequest["model"], messages: Message[]): Promise<Body> {
  let body: Body | undefined;
  vi.stubGlobal("fetch", async (_url: unknown, init: { body: string }) => {
    body = JSON.parse(init.body);
    return new Response("{}", { status: 400 });
  });
  const context = normalizeContext({ systemPrompt: "Be brief.", messages, tools } as Parameters<
    typeof normalizeContext
  >[0]);
  await streamRunModel(model, context).stream.result();
  return body!;
}

/** Each marked message block, as message index, type and marker. */
const marked = (body: Body) =>
  body.messages.flatMap(({ content }, index) =>
    typeof content === "string"
      ? []
      : content.flatMap((block) =>
          block.cache_control ? [[index, block.type, block.cache_control]] : [],
        ),
  );
const markerCount = (body: Body) =>
  [...(body.tools ?? []), ...(body.system ?? [])].filter((block) => block.cache_control).length +
  marked(body).length;

describe("the Anthropic prompt cache across turns", () => {
  it.each<[string, Message[], unknown[]]>([
    ["nothing on a first turn", [prompt], [[0, "text", SHORT]]],
    [
      "history that ends in text",
      [user("a"), assistant([text("b")]), user("recap"), prompt],
      [
        [2, "text", SHORT],
        [3, "text", SHORT],
      ],
    ],
    [
      "the same place within the turn's tool loop",
      [user("a"), assistant([text("b")]), prompt, assistant([call("c1")]), result("c1")],
      [
        [1, "text", SHORT],
        [4, "tool_result", SHORT],
      ],
    ],
    [
      "history that ends in tool results",
      [user("a"), assistant([call("c1"), call("c2")]), result("c1"), result("c2"), prompt],
      [
        [2, "tool_result", SHORT],
        [3, "text", SHORT],
      ],
    ],
    [
      "the text before a trailing thinking block",
      [user("a"), assistant([text("b"), thinking]), prompt],
      [
        [1, "text", SHORT],
        [2, "text", SHORT],
      ],
    ],
    [
      "the message before one with only thinking or empty text",
      [user("a"), assistant([thinking, text(" ")]), prompt],
      [
        [0, "text", SHORT],
        [2, "text", SHORT],
      ],
    ],
  ])("marks %s", async (_, messages, expected) => {
    const body = await sent(API_KEY, messages);

    expect(marked(body)).toEqual(expected);
    expect(markerCount(body)).toBeLessThanOrEqual(4);
  });

  it("keeps the cache lifetime pi-ai uses", async () => {
    vi.stubEnv("PI_CACHE_RETENTION", "long");
    const long = { type: "ephemeral", ttl: "1h" };

    expect(marked(await sent(API_KEY, [user("a"), assistant([text("b")]), prompt]))).toEqual([
      [1, "text", long],
      [2, "text", long],
    ]);
  });

  it.each<[string, AgentRunRequest["model"]]>([
    // pi-ai already spends all four markers on a subscription token.
    ["a subscription token", { ...API_KEY, apiKey: "sk-ant-oat-fixture" }],
    [
      "a subscription sign-in",
      {
        provider: "anthropic",
        id: MODEL_ID,
        oauth: {
          credential: {
            type: "oauth",
            access: "sk-ant-oat-fixture",
            refresh: "refresh",
            expires: Date.now() + 3_600_000,
          },
        },
      },
    ],
    ["another provider", { provider: "minimax", id: "MiniMax-M2.7", apiKey: "fixture" }],
  ])("adds no marker with %s", async (_, model) => {
    const body = await sent(model, [user("a"), assistant([text("b")]), prompt]);

    expect(marked(body)).toEqual([[2, "text", SHORT]]);
  });
});
