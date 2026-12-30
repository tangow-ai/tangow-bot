import { once } from "node:events";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AgentRuntimeEvent } from "@tangow/adapter-kit";
import { CODEX_CONNECTION_PROVIDER } from "@tangow/contracts";
import { expect, it, onTestFinished, vi } from "vitest";
import { codexRuntimeAt, createCodexRuntime } from "../../adapters/src/codex-runtime.js";
import { WORKER_LIMITS } from "../../adapters/src/runtime-worker/limits.js";
import { startWorkerRun } from "./worker-run-fixture.js";

const launched = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>();
  const { fileURLToPath } = await import("node:url");
  const stub = fileURLToPath(new URL("./codex-cli.test-support.mjs", import.meta.url));
  return {
    ...real,
    spawn(file: string, args: string[], options: import("node:child_process").SpawnOptions) {
      if (!file.endsWith("/codex")) return real.spawn(file, args, options);
      launched(args, options);
      return real.spawn(process.execPath, [stub, ...args], {
        ...options,
        stdio: ["pipe", "pipe", "inherit"],
      });
    },
  };
});

const account = "fixture-account";
const claims = { "https://api.openai.com/auth": { chatgpt_account_id: account } };
const token = `fixture.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
const model = { provider: CODEX_CONNECTION_PROVIDER, id: "gpt-6-sol", apiKey: token };

it.each(["max", null, "minimal"] as const)(
  "passes only listed Codex effort (%s)",
  async (thinkingLevel) => {
    launched.mockClear();
    const events = codexRuntimeAt("http://127.0.0.1:1").run({
      runId: "effort",
      threadId: "thread",
      botId: "bot",
      model: { ...model, thinkingLevel },
      prompt: "Loop 0",
      instructions: "",
      history: [],
      tools: [],
    });
    await Array.fromAsync(events);
    const [args] = launched.mock.calls[0]!;
    const flags = args.flatMap((arg: string, index: number) =>
      arg.startsWith("model_reasoning_effort=") ? [args[index - 1], arg] : [],
    );
    expect(flags).toEqual(thinkingLevel === "max" ? ["-c", "model_reasoning_effort=max"] : []);
  },
);

it("gives Codex a message sent during two parallel calls once, in the tag its prompt names", async () => {
  const message = {
    id: "steering",
    messageId: "message",
    text: "Include the train.",
    images: [{ name: "wall.png", data: new Uint8Array([1]), mimeType: "image/png" as const }],
  };
  const events = codexRuntimeAt("http://127.0.0.1:1").run({
    runId: "sent",
    threadId: "thread",
    botId: "bot",
    model,
    prompt: "Look up the itinerary.",
    instructions: "",
    history: [],
    tools: [{ name: "look_up", description: "", inputSchema: { type: "object" } }],
    executeTool: async () => ({ found: true }),
    claimSteering: async (seen) => (seen.includes(message.id) ? [] : [message]),
  });
  expect((await Array.fromAsync(events)).at(-1)).toMatchObject({
    type: "done",
    text: JSON.stringify(["<tag>\nInclude the train.\n</tag>", "image"]),
  });
});

it("isolates ChatGPT credentials and delivers Codex messages and usage through the bot", async () => {
  launched.mockClear();
  for (const key of ["CODEX_API_KEY", "OPENAI_API_KEY", "CODEX_ACCESS_TOKEN"])
    vi.stubEnv(key, "unrelated-key");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const runtime = createCodexRuntime();
  const events: AgentRuntimeEvent[] = [];
  const run = await startWorkerRun({
    steps: [],
    catalogModel: model,
    runtime: () => ({
      ...runtime,
      async *run(request, context) {
        for await (const event of runtime.run(request, context)) {
          events.push(event);
          yield event;
        }
      },
    }),
  });
  onTestFinished(() => run.close());
  const runId = await run.send("Send the update.");
  await run.continueRun(runId);
  expect(launched).toHaveBeenCalledOnce();
  const [args, { cwd, env }] = launched.mock.calls[0]!;
  expect(Object.keys(env).sort()).toEqual([
    "CODEX_HOME",
    "HOME",
    "PATH",
    "TANGOW_CODEX_ACCOUNT",
    "TANGOW_CODEX_TOKEN",
  ]);
  expect(env.HOME).toBe(cwd);
  expect(env.CODEX_HOME).toBe(cwd);
  expect(env.TANGOW_CODEX_TOKEN).toBe(token);
  expect(env.TANGOW_CODEX_ACCOUNT).toBe(account);
  expect(args.join(" ")).not.toContain(token);
  expect(args.join(" ")).not.toContain(account);
  expect(args[args.indexOf("-m") + 1]).toBe(model.id);
  expect(args).toContain("--ephemeral");
  expect(args).toContain("--ignore-user-config");
  expect(args[args.indexOf("--sandbox") + 1]).toBe("read-only");
  expect(args).toContain('approval_policy="never"');
  expect(existsSync(cwd)).toBe(false);
  expect(events).toContainEqual({
    type: "usage",
    provider: model.provider,
    model: model.id,
    inputTokens: 31,
    cacheReadTokens: 7,
    cacheWriteTokens: 3,
    outputTokens: 4,
  });
  expect(events.at(-1)).toMatchObject({ type: "done", text: "Done." });
  expect(
    (await run.runEntries(runId)).flatMap((e) =>
      e.type === "assistant.text" && e.payload.toPerson ? e.payload.blocks : [],
    ),
  ).toContainEqual(expect.objectContaining({ kind: "text", text: "Update sent." }));
});

it("stops a silent Codex loop before it can exceed the model request budget", async () => {
  let requests = 0;
  const server = createServer((_req, res) => {
    requests++;
    res.writeHead(204).end();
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
  const events = runtime.run({
    runId: "loop",
    threadId: "thread",
    botId: "bot",
    model,
    prompt: `Loop ${WORKER_LIMITS.modelRequestsPerAttempt + 1}`,
    instructions: "",
    history: [],
    tools: [],
  });
  await expect(events[Symbol.asyncIterator]().next()).rejects.toThrow(
    "Codex could not complete the run",
  );
  expect(requests).toBe(WORKER_LIMITS.modelRequestsPerAttempt);
});
