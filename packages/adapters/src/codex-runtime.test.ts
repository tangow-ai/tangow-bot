import { once } from "node:events";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { json } from "node:stream/consumers";
import type { AgentRunRequest } from "@tangow/adapter-kit";
import { CODEX_CONNECTION_PROVIDER, CODEX_SIGN_IN_REQUIRED } from "@tangow/contracts";
import { expect, it, onTestFinished, vi } from "vitest";
import { builtinAgentTools } from "./builtin-tools.js";
import { codexBinary, codexRuntimeAt } from "./codex-runtime.js";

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
  input: { tools?: Tool[]; call_id?: string; output?: string }[];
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

it.skipIf(!existsSync(codexBinary() ?? ""))(
  "limits the pinned Codex tool surface and refuses direct shell calls",
  async () => {
    const requests: ResponsesBody[] = [];
    let authenticated = true;
    const { rm: remove } =
      await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    let snapshotFound: boolean | undefined;
    vi.mocked(rm).mockImplementationOnce(async (home, options) => {
      if (typeof home === "string" && existsSync(home))
        snapshotFound = existsSync(path.join(home, "shell_snapshots"));
      await remove(home, options);
    });
    const server = createServer(async (req, res) => {
      if (req.url !== "/responses" || req.method !== "POST") {
        res.writeHead(404).end();
        return;
      }
      authenticated &&=
        req.headers.authorization === `Bearer ${token}` &&
        req.headers["chatgpt-account-id"] === "fixture-account";
      requests.push((await json(req)) as ResponsesBody);
      const item =
        requests.length === 1
          ? {
              type: "function_call",
              id: "call",
              call_id: "direct",
              name: "exec_command",
              arguments: '{"cmd":"echo unexpected"}',
            }
          : {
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
    const runtime = codexRuntimeAt(`http://127.0.0.1:${address.port}`);
    const events = runtime.run(request, { userId: "member", signal: AbortSignal.timeout(15_000) });
    for await (const event of events) if (event.type === "done") expect(event.text).toBe("Done.");
    expect(authenticated).toBe(true);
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
