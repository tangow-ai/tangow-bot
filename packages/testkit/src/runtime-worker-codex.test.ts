import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { setTimeout } from "node:timers/promises";
import type { AgentRuntimeEvent, ConnectorProvider } from "@tangow/adapter-kit";
import { CODEX_CONNECTION_PROVIDER } from "@tangow/contracts";
import { expect, it, onTestFinished, vi } from "vitest";
import { codexRuntimeAt, createCodexRuntime } from "../../adapters/src/codex-runtime.js";
import { WORKER_LIMITS } from "../../adapters/src/runtime-worker/limits.js";
import { startWorkerRun } from "./worker-run-fixture.js";

const launched = vi.hoisted(() => vi.fn());
/** The running Codex, and what it was sent. */
const codex = vi.hoisted(() => ({
  child: undefined as ChildProcess | undefined,
  sent: [] as { method?: string; params?: unknown }[],
}));
vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>();
  const { fileURLToPath } = await import("node:url");
  const stub = fileURLToPath(new URL("./codex-cli.test-support.mjs", import.meta.url));
  return {
    ...real,
    spawn(file: string, args: string[], options: import("node:child_process").SpawnOptions) {
      if (!file.endsWith("/codex")) return real.spawn(file, args, options);
      launched(args, options);
      const child = real.spawn(process.execPath, [stub, ...args], {
        ...options,
        stdio: ["pipe", "pipe", "inherit"],
      });
      codex.child = child;
      codex.sent = [];
      const write = child.stdin.write.bind(child.stdin);
      child.stdin.write = ((line: string, written: () => void) => {
        codex.sent.push(JSON.parse(line));
        return write(line, written);
      }) as typeof child.stdin.write;
      return child;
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

const steers = () => codex.sent.filter(({ method }) => method === "turn/steer");

const lookUp = {
  runId: "sent",
  threadId: "thread",
  botId: "bot",
  model,
  prompt: "Look up the itinerary.",
  instructions: "",
  history: [],
  tools: [{ name: "look_up", description: "", inputSchema: { type: "object" } }],
  executeTool: async (): Promise<unknown> => ({ found: true }),
};

it("gives Codex a message sent during two parallel calls once, as user input with its photo", async () => {
  const secret = "fixture-secret-value";
  // Repeated by Codex on one line, this photo would pass the limit on what one may hold.
  const data = new Uint8Array(WORKER_LIMITS.modelRequestBytes);
  const message = {
    id: "steering",
    messageId: "message",
    text: `Include the train. The code is ${secret}.`,
    images: [{ name: "wall.png", data, mimeType: "image/png" as const }],
  };
  const events = codexRuntimeAt("http://127.0.0.1:1").run({
    ...lookUp,
    secrets: [secret],
    claimSteering: async (seen) => {
      const claimed = seen.includes(message.id) ? [] : [message];
      await setTimeout(50);
      return claimed;
    },
  });
  const { text } = (await Array.fromAsync(events)).at(-1) as { text: string };
  // Codex had the photo by the time the calls returned.
  expect(JSON.parse(text)).toEqual({
    results: ['{"found":true}', '{"found":true}'],
    photos: [data.byteLength],
  });
  const [steer, ...more] = steers();
  expect(more).toEqual([]);
  expect(JSON.stringify(steer)).toContain("Include the train. The code is");
  expect(JSON.stringify(steer)).not.toContain(secret);
});

it("leaves a message sent after Codex's turn ended to a follow-up run", async () => {
  const route = { connectorId: "notes", resourceId: "notes-server", toolName: "look_up" };
  const tools: ConnectorProvider = {
    describe: () => ({
      id: "notes",
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: { discover: true, oauth: false, secretsBrokered: true },
    }),
    discoverTools: async () => [
      { name: "look_up", description: "Look up", inputSchema: { type: "object" }, route },
    ],
    async *execute() {
      const input = codex.child!.stdin!;
      if (!input.writableFinished) await once(input, "finish");
      await run.send("Include the train.");
      yield { type: "result", data: { found: true } };
    },
  };
  const run = await startWorkerRun({
    steps: [],
    catalogModel: model,
    runtime: () => createCodexRuntime(),
    tools,
  });
  onTestFinished(() => run.close());
  await run.continueRun(await run.send("Give up on the lookup."));
  expect(steers()).toEqual([]);
  expect(await run.prisma.run.count({ where: { trigger: "follow_up", status: "queued" } })).toBe(1);
});

it.each([
  ["a turn that fails", { prompt: "Fail the turn." }],
  ["a refused handshake", { instructions: "Refuse initialize." }],
  ["a refused thread", { instructions: "Refuse thread/start." }],
  ["a refused turn", { instructions: "Refuse turn/start." }],
])("fails the run on %s, which Codex exits normally after", async (_, asked) => {
  const events = codexRuntimeAt("http://127.0.0.1:1").run({ ...lookUp, ...asked });
  await expect(Array.fromAsync(events)).rejects.toThrow("Codex could not complete the run");
  expect(codex.child!.exitCode).toBe(0);
});

it.each(["before", "during", "after"])(
  "ends the run when Codex dies %s the claim of a message",
  async (moment) => {
    let closed: Promise<unknown> | undefined;
    const die = () => {
      closed ??= once(codex.child!, "close");
      codex.child!.kill("SIGKILL");
      return closed;
    };
    const claimSteering = vi.fn(async (seen: readonly string[]) => {
      if (moment === "during") await die();
      return seen.length ? [] : [{ id: "steering", messageId: "message", text: "Crash." }];
    });
    const events = codexRuntimeAt("http://127.0.0.1:1").run({
      ...lookUp,
      executeTool: async () => {
        if (moment === "before") await die();
        return { found: true };
      },
      claimSteering,
    });
    await expect(Array.fromAsync(events)).rejects.toThrow("Codex could not complete the run");
    // A message Codex can no longer take stays unclaimed, for a follow-up run.
    if (moment === "before") expect(claimSteering).not.toHaveBeenCalled();
    else expect(steers()).toHaveLength(1);
  },
);

it("logs a web search whose query Codex does not report", async () => {
  const events = await Array.fromAsync(
    codexRuntimeAt("http://127.0.0.1:1").run({ ...lookUp, prompt: "Search the web." }),
  );
  expect(events.flatMap((e) => (e.type === "transcript" ? e.entries : []))).toEqual([
    expect.objectContaining({ kind: "call", name: "web_search", args: {} }),
    expect.objectContaining({ kind: "result", output: expect.stringContaining("no results") }),
  ]);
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
  expect(args).toContain(`model="${model.id}"`);
  expect(codex.sent).toContainEqual(
    expect.objectContaining({
      method: "thread/start",
      params: { cwd, ephemeral: true, sandbox: "read-only", approvalPolicy: "never" },
    }),
  );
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
