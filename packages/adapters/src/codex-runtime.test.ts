import { once } from "node:events";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import path from "node:path";
import { json } from "node:stream/consumers";
import type { AgentRunRequest } from "@tangow/adapter-kit";
import { CODEX_CONNECTION_PROVIDER, CODEX_SIGN_IN_REQUIRED } from "@tangow/contracts";
import { expect, it, onTestFinished, vi } from "vitest";
import { builtinAgentTools } from "./builtin-tools.js";
import { codexBinary, codexRuntimeAt } from "./codex-runtime.js";
import { nightGoal, nightTools } from "./night-tools.js";

vi.mock("node:fs/promises", { spy: true });

const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "fixture-account" } };
const token = `fixture.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
const request: AgentRunRequest = {
  runId: "run",
  threadId: "thread",
  botId: "bot",
  prompt: "Check the tools.",
  instructions: "Use Tangow tools.",
  history: [],
  tools: builtinAgentTools.filter((tool) => tool.name === "message_user"),
  model: { provider: CODEX_CONNECTION_PROVIDER, id: "gpt-6-sol", apiKey: token },
};

it.each([
  ["openai", token],
  [CODEX_CONNECTION_PROVIDER, undefined],
  [CODEX_CONNECTION_PROVIDER, "fixture.e30.signature"],
])("requires a ChatGPT account before starting Codex (%#)", async (provider, apiKey) => {
  const model = { ...request.model, provider, apiKey };
  const events = codexRuntimeAt("http://127.0.0.1:1").run(
    { ...request, model },
    { userId: "member" },
  );
  await expect(events[Symbol.asyncIterator]().next()).rejects.toThrow(CODEX_SIGN_IN_REQUIRED);
});

type Tool = { name?: string; type: string; description?: string; tools?: Tool[] };
type ResponsesBody = {
  tools?: Tool[];
  input: {
    role?: string;
    content?: unknown;
    tools?: Tool[];
    call_id?: string;
    output?: string | { text: string }[];
  }[];
};

function advertisedTools(body: ResponsesBody) {
  const names = new Set<string>();
  function visit(tool: Tool, prefix = "") {
    const name = prefix + (tool.name ?? tool.type);
    if (tool.tools) {
      for (const nested of tool.tools) visit(nested, `${name}.`);
      return;
    }
    names.add(name);
    if (tool.name === "exec")
      for (const match of tool.description?.matchAll(/^### `([^`]+)`/gm) ?? [])
        names.add(match[1]!);
  }
  for (const tool of body.tools ?? []) visit(tool);
  for (const item of body.input) for (const tool of item.tools ?? []) visit(tool);
  return names;
}

type OutputItem = Record<string, unknown>;

/** A provider that answers each model request with the next item, then with a final message. */
async function startProvider(
  items: OutputItem[],
  other?: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>,
) {
  const requests: ResponsesBody[] = [];
  const auth = { ok: true };
  const server = createServer(async (req, res) => {
    auth.ok &&=
      req.headers.authorization === `Bearer ${token}` &&
      req.headers["chatgpt-account-id"] === "fixture-account";
    if (await other?.(req, res)) return;
    if (req.url !== "/responses" || req.method !== "POST") {
      res.writeHead(404).end();
      return;
    }
    requests.push((await json(req)) as ResponsesBody);
    const item = items[requests.length - 1] ?? {
      type: "message",
      role: "assistant",
      id: "message",
      content: [{ type: "output_text", text: "Done." }],
    };
    const response = { id: `response-${requests.length}` };
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const event of [
      { type: "response.created", response },
      { type: "response.output_item.done", item },
      { type: "response.completed", response },
    ])
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    res.end();
  });
  server.listen(0, "127.0.0.1");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing local server");
  return { url: `http://127.0.0.1:${address.port}`, requests, auth };
}

it.skipIf(!existsSync(codexBinary() ?? ""))(
  "limits the pinned Codex tool surface and refuses direct shell calls",
  async () => {
    const { rm: remove } =
      await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    let snapshotFound: boolean | undefined;
    vi.mocked(rm).mockImplementationOnce(async (home, options) => {
      if (typeof home === "string" && existsSync(home))
        snapshotFound = existsSync(path.join(home, "shell_snapshots"));
      await remove(home, options);
    });
    const { url, requests, auth } = await startProvider([
      {
        type: "function_call",
        id: "call",
        call_id: "direct",
        name: "exec_command",
        arguments: '{"cmd":"echo unexpected"}',
      },
    ]);
    const events = codexRuntimeAt(url).run(request, {
      userId: "member",
      signal: AbortSignal.timeout(15_000),
    });
    for await (const event of events) if (event.type === "done") expect(event.text).toBe("Done.");
    expect(auth.ok).toBe(true);
    expect(snapshotFound).toBe(false);
    expect(advertisedTools(requests[0]!)).toEqual(
      new Set([
        "functions.exec",
        "functions.wait",
        "functions.request_user_input_async",
        "apply_patch",
        "clock__curr_time",
        "list_mcp_resource_templates",
        "list_mcp_resources",
        "read_mcp_resource",
      ]),
    );
    expect(requests[1]?.input).toContainEqual(
      expect.objectContaining({
        call_id: "direct",
        output: expect.stringContaining("unsupported call"),
      }),
    );
  },
);

it.skipIf(!existsSync(codexBinary() ?? "")).each([
  [
    "answered",
    200,
    {
      output: "Trains leave hourly.",
      results: [{ type: "text_result", title: "Trains", url: "https://example.test/" }],
    },
    "https://example.test/",
  ],
  ["failed", 400, { error: { message: "Search unavailable." } }, "no results"],
])(
  "searches the web through the pinned Codex and reports a search that %s",
  async (_outcome, status, answer, logged) => {
    const searches: unknown[] = [];
    const { url, requests, auth } = await startProvider(
      [
        {
          type: "custom_tool_call",
          id: "call",
          call_id: "search",
          name: "exec",
          input: 'text(await tools.web__run({ search_query: [{ q: "trains" }] }))',
        },
      ],
      async (req, res) => {
        if (req.url !== "/alpha/search") return false;
        searches.push(((await json(req)) as { commands: unknown }).commands);
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(answer));
        return true;
      },
    );
    const events = codexRuntimeAt(url).run(
      {
        ...request,
        instructions: "Search with mcp__tangow__web_search.",
        tools: builtinAgentTools.filter((tool) => tool.name === "web_search"),
      },
      { userId: "member", signal: AbortSignal.timeout(15_000) },
    );
    const reported: unknown[] = [];
    for await (const event of events)
      if (event.type === "transcript") reported.push(...event.entries);
    expect(auth.ok).toBe(true);
    expect(searches).toEqual([expect.objectContaining({ search_query: [{ q: "trains" }] })]);
    expect(JSON.stringify(requests[0])).toContain("Search with web__run.");
    if (status === 200) expect(JSON.stringify(requests[1])).toContain("Trains leave hourly.");
    expect(reported).toEqual([
      expect.objectContaining({ kind: "call", name: "web_search", args: { query: "trains" } }),
      expect.objectContaining({
        kind: "result",
        output: expect.stringContaining(logged),
      }),
    ]);
  },
);

it.skipIf(!existsSync(codexBinary() ?? ""))(
  "keeps Codex native tools inert during memory runs",
  async () => {
    const exec = (input: string, index: number) => ({
      type: "custom_tool_call",
      id: `item${index}`,
      call_id: `call${index}`,
      name: "exec",
      input,
    });
    const { url, requests } = await startProvider([
      ...[
        "text(ALL_TOOLS.map(t=>t.name).sort()); text([typeof fetch,typeof process,typeof require,typeof WebSocket])",
        'text(await tools.apply_patch("*** Begin Patch\\n*** Add File: night-check.txt\\n+test\\n*** End Patch"))',
        'text(await tools.message_user__request_user_input({questions:[{title:"Test",options:["One","Two"]}]}))',
        "text(await tools.list_mcp_resources({})); text(await tools.list_mcp_resource_templates({}))",
      ].map(exec),
      {
        type: "function_call",
        id: "async",
        call_id: "async",
        name: "request_user_input_async",
        arguments: JSON.stringify({ questions: [{ title: "Test", options: ["One", "Two"] }] }),
      },
    ]);
    const events = codexRuntimeAt(url).run(
      { ...request, instructions: nightGoal, tools: nightTools },
      { userId: "member", signal: AbortSignal.timeout(15000) },
    );
    const observed = [];
    for await (const event of events) observed.push(event.type);
    expect(observed).toContain("done");
    expect(observed).not.toContain("ask");
    expect(advertisedTools(requests[0]!)).toEqual(
      new Set([
        "functions.exec",
        "functions.wait",
        "functions.request_user_input_async",
        "apply_patch",
        "clock__curr_time",
        "list_mcp_resource_templates",
        "list_mcp_resources",
        "read_mcp_resource",
      ]),
    );
    const output = (n: number) => {
      const result = requests[n]?.input.at(-1)?.output;
      if (!Array.isArray(result)) throw new Error("Missing code output");
      return result;
    };
    expect(JSON.parse(output(1)[1]!.text)).toEqual([
      "apply_patch",
      "clock__curr_time",
      "list_mcp_resource_templates",
      "list_mcp_resources",
      "mcp__tangow__memory_grep",
      "mcp__tangow__memory_read",
      "mcp__tangow__remember",
      "mcp__tangow__retire",
      "message_user__request_user_input",
      "read_mcp_resource",
    ]);
    expect(JSON.parse(output(1)[2]!.text)).toEqual(Array(4).fill("undefined"));
    expect(output(2).at(-1)?.text).toContain("read-only sandbox");
    expect(output(3).at(-1)?.text).toContain("unavailable");
    expect(
      output(4)
        .slice(1)
        .map((row) => JSON.parse(row.text)),
    ).toEqual([{ resources: [] }, { resourceTemplates: [] }]);
  },
);

it.skipIf(!existsSync(codexBinary() ?? ""))(
  "gives the pinned Codex a message sent while it works, without cutting its script short",
  async () => {
    const { url, requests } = await startProvider([
      {
        type: "custom_tool_call",
        id: "call",
        call_id: "look_up",
        name: "exec",
        input: "await tools.mcp__tangow__look_up({}); text(await tools.mcp__tangow__look_up({}))",
      },
    ]);
    const photo = {
      name: "wall.png",
      mimeType: "image/png" as const,
      data: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
    };
    const message = {
      id: "steering",
      messageId: "message",
      text: "Include the train.",
      images: [photo],
    };
    let calls = 0;
    const events = codexRuntimeAt(url).run(
      {
        ...request,
        tools: [{ name: "look_up", description: "", inputSchema: { type: "object" } }],
        executeTool: async () => ({ call: ++calls }),
        claimSteering: async (seen) => (seen.includes(message.id) ? [] : [message]),
      },
      { userId: "member", signal: AbortSignal.timeout(15_000) },
    );
    for await (const event of events) if (event.type === "done") expect(event.text).toBe("Done.");
    expect(requests).toHaveLength(2);
    const { output } = requests[1]!.input.find((item) => item.output)!;
    expect(JSON.stringify(output)).toMatch(/call\W+2/);
    const sent = requests[1]!.input.filter((item) =>
      JSON.stringify(item).includes("Include the train."),
    );
    expect(sent).toEqual([expect.objectContaining({ role: "user" })]);
    expect(JSON.stringify(sent)).toContain('"type":"input_image"');
  },
);
