import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { text } from "node:stream/consumers";

assert.equal(realpathSync(process.env.CODEX_HOME), process.cwd());
const args = process.argv.slice(2);
assert.equal(args.at(-1), "-");
assert.match(await text(process.stdin), /Send the update\./);
const config = args.find((arg) => arg.startsWith("mcp_servers.tangow="));
const url = config.match(/url="([^"]+)"/)[1];
const response = await fetch(url, {
  method: "POST",
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "message_user", arguments: { message: "Update sent." } },
  }),
});
const { result } = await response.json();
assert.equal(result.isError, false);
for (const message of ["Working.", "Done."]) {
  console.log(
    JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: message } }),
  );
}
console.log(
  JSON.stringify({
    type: "turn.completed",
    usage: { input_tokens: 31, cached_input_tokens: 7, output_tokens: 4 },
  }),
);
