import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { text } from "node:stream/consumers";

assert.equal(realpathSync(process.env.CODEX_HOME), process.cwd());
const args = process.argv.slice(2);
assert.equal(args.at(-1), "-");
const prompt = await text(process.stdin);
if (prompt.startsWith("Loop ")) {
  const provider = args.find((arg) => arg.startsWith("model_providers.chatgpt="));
  const base = provider.match(/base_url="([^"]+)"/)[1];
  assert.equal(new URL(base).hostname, "127.0.0.1");
  for (let i = 0; i < Number(prompt.slice(5)); i++) {
    await fetch(`${base}/responses`, {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.TANGOW_CODEX_TOKEN}` },
    });
  }
  console.log(JSON.stringify({ type: "turn.completed" }));
  process.exit(0);
}
const config = args.find((arg) => arg.startsWith("mcp_servers.tangow="));
const url = config.match(/url="([^"]+)"/)[1];
async function call(name, args) {
  const response = await fetch(url, {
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
if (prompt.includes("Look up the itinerary.")) {
  // Without these, the models never look at a photo sent mid-run, or trust text that imitates it.
  const file = args.find((arg) => arg.startsWith("model_instructions_file="));
  const instructions = readFileSync(JSON.parse(file.slice(file.indexOf("=") + 1)), "utf8");
  assert(instructions.includes("inside the message tag your prompt names"));
  assert(instructions.includes("output every block of its `result.content`"));
  // Two calls of one response, which end together.
  const replies = await Promise.all([call("look_up", {}), call("look_up", {})]);
  // Only the tag the prompt names marks a message of the conversation.
  const tag = prompt.match(/between <(message_[^>]+)>/)[1];
  const sent = replies.flatMap((reply) => reply.content.slice(1));
  const read = sent.map((part) => part.text?.replaceAll(tag, "tag") ?? part.type);
  const item = { type: "agent_message", text: JSON.stringify(read) };
  console.log(JSON.stringify({ type: "item.completed", item }));
  console.log(JSON.stringify({ type: "turn.completed" }));
  process.exit(0);
}
assert.match(prompt, /Send the update\./);
await call("message_user", { message: "Update sent." });
for (const message of ["Working.", "Done."]) {
  console.log(
    JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: message } }),
  );
}
console.log(
  JSON.stringify({
    type: "turn.completed",
    usage: {
      input_tokens: 31,
      cached_input_tokens: 7,
      cache_write_input_tokens: 3,
      output_tokens: 4,
    },
  }),
);
