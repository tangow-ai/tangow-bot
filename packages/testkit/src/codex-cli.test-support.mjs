import assert from "node:assert/strict";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { createInterface } from "node:readline";

assert.equal(realpathSync(process.env.CODEX_HOME), process.cwd());
const args = process.argv.slice(2);
assert.equal(args[0], "app-server");
const setting = (name) => args.find((arg) => arg.startsWith(`${name}=`)).slice(name.length + 1);
const instructions = readFileSync(JSON.parse(setting("model_instructions_file")), "utf8");

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const read = async () => {
  const { value } = await lines.next();
  return value && JSON.parse(value);
};
const emit = (message) => console.log(JSON.stringify(message));
/** The real CLI ends only once its input is closed, and exits 0 even then after a failure. */
async function inputClosed() {
  assert.equal(await read(), undefined);
  process.exit(0);
}
async function accept(method, result) {
  const { id, ...request } = await read();
  assert.equal(request.method, method);
  if (instructions.includes(`Refuse ${method}.`)) {
    emit({ id, error: { code: -32600, message: "Refused." } });
    await inputClosed();
  }
  // Codex numbers its own requests, which can match the id of one it has not answered yet.
  emit({ id, method: "item/commandExecution/requestApproval", params: {} });
  const refusal = await read();
  assert.equal(refusal.id, id);
  assert(refusal.error && !("result" in refusal));
  emit({ id, result });
  return request.params;
}
await accept("initialize", {});
assert.equal((await read()).method, "initialized");
await accept("thread/start", { thread: { id: "thread-1" } });
const { threadId, input } = await accept("turn/start", { turn: { id: "turn-1" } });
assert.equal(threadId, "thread-1");
const prompt = input[0].text;

const say = (text) =>
  emit({ method: "item/completed", params: { item: { type: "agentMessage", text } } });
const steered = [];
const ended = (async () => {
  for (let message = await read(); message; message = await read()) {
    assert.equal(message.method, "turn/steer");
    const { threadId, expectedTurnId, input } = message.params;
    assert.deepEqual([threadId, expectedTurnId], ["thread-1", "turn-1"]);
    if (input[0].text === "Crash.") process.exit(1);
    // The real CLI repeats each input it takes on one line.
    emit({ method: "item/completed", params: { item: { type: "userMessage", content: input } } });
    emit({ id: message.id, result: { turnId: "turn-1" } });
    steered.push(...input);
  }
})();
async function finish(status = "completed") {
  emit({ method: "turn/completed", params: { turn: { id: "turn-1", status } } });
  await ended;
}

const mcp = setting("mcp_servers.tangow").match(/url="([^"]+)"/)[1];
async function call(name, args) {
  const response = await fetch(mcp, {
    method: "POST",
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const { result } = await response.json();
  assert.equal(result.isError, false);
  return result;
}

if (prompt.startsWith("Loop ")) {
  const base = setting("model_providers.chatgpt").match(/base_url="([^"]+)"/)[1];
  assert.equal(new URL(base).hostname, "127.0.0.1");
  for (let i = 0; i < Number(prompt.slice(5)); i++) {
    await fetch(`${base}/responses`, {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.TANGOW_CODEX_TOKEN}` },
    });
  }
  await finish();
} else if (prompt.includes("Look up the itinerary.")) {
  // Two calls of one response, which end together.
  const replies = await Promise.all([call("look_up", {}), call("look_up", {})]);
  const photos = steered.filter(({ type }) => type === "localImage");
  say(
    JSON.stringify({
      results: replies.flatMap(({ content }) => content.map((part) => part.text ?? part.type)),
      photos: photos.map((photo) => statSync(photo.path).size),
    }),
  );
  await finish();
} else if (prompt.includes("Give up on the lookup.")) {
  // The turn can end while a tool the model stopped waiting for still runs.
  const late = call("look_up", {});
  await finish();
  await late;
} else if (prompt.includes("Fail the turn.")) {
  say("Half of the answer.");
  await finish("failed");
} else if (prompt.includes("Search the web.")) {
  emit({
    method: "item/completed",
    params: { item: { type: "webSearch", id: "search", query: "", action: null, results: null } },
  });
  await finish();
} else {
  assert.match(prompt, /Send the update\./);
  await call("message_user", { message: "Update sent." });
  say("Working.");
  say("Done.");
  const total = {
    inputTokens: 31,
    cachedInputTokens: 7,
    cacheWriteInputTokens: 3,
    outputTokens: 4,
  };
  emit({ method: "thread/tokenUsage/updated", params: { tokenUsage: { total } } });
  await finish();
}
process.exit(0);
