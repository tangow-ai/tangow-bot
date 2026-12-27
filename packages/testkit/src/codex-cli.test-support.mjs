import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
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
assert.match(prompt, /Send the update\./);
const config = args.find((arg) => arg.startsWith("mcp_servers.tangow="));
const url = config.match(/url="([^"]+)"/)[1];
const page = await fetch(url, {
  method: "POST",
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "web_fetch", arguments: { url: "https://example.test/page" } },
  }),
});
const output = (await page.json()).result.content[0].text;
const match =
  /^<external_content source="web_fetch" id="([^"]+)">\n.*Hello from fake web.*\n<\/external_content id="\1">$/s.exec(
    output,
  );
assert(match);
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
for (const message of ["Working.", match[1]]) {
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
