import assert from "node:assert/strict";
import { existsSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { text } from "node:stream/consumers";

const args = process.argv.slice(2);
const home = process.env.CLAUDE_CONFIG_DIR;
const marker = path.join(home, "signed-in");
const key = process.env.ANTHROPIC_API_KEY;
assert.equal(home, process.env.HOME);
assert(
  !Object.keys(process.env).some(
    (k) =>
      (k.startsWith("ANTHROPIC_") && k !== "ANTHROPIC_API_KEY") || k === "CLAUDE_CODE_OAUTH_TOKEN",
  ),
);
if (args[0] === "auth") {
  assert.equal(key, undefined);
  switch (args[1]) {
    case "login":
      assert(args.includes("--claudeai"));
      console.log("https://claude.ai/oauth/authorize?fixture");
      assert.equal((await text(process.stdin)).trim(), "example#state");
      writeFileSync(marker, "fixture");
      break;
    case "status":
      console.log(JSON.stringify({ loggedIn: existsSync(marker), authMethod: "claude.ai" }));
      break;
    case "logout":
      unlinkSync(marker);
      break;
    default:
      assert.fail();
  }
} else {
  const option = (key) => args[args.indexOf(key) + 1];
  assert(args.includes("--restricted") && !args.includes("--bare"));
  // Without it the CLI prints no final usage per response.
  assert(args.includes("--include-partial-messages"));
  assert.equal(option("--tools"), "");
  const url = JSON.parse(option("--mcp-config")).mcpServers.tangow.url;
  async function rpc(method, params) {
    const res = await fetch(url, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const { result, error } = await res.json();
    assert(!error && !result.isError, JSON.stringify(error ?? result));
    return result;
  }
  // The stream-json events the real CLI prints around each model response and tool call.
  const emit = (event) => console.log(JSON.stringify(event));
  let responses = 0;
  function respond(content) {
    responses += 1;
    const usage = { input_tokens: 4, cache_read_input_tokens: 100, cache_creation_input_tokens: 2 };
    // Block events repeat the usage from the start of the response; the final count comes last.
    const message = {
      id: `msg_${process.pid}_${responses}`,
      model: `claude-${option("--model")}-test`,
      usage: { ...usage, output_tokens: 1 },
    };
    emit({ type: "stream_event", event: { type: "message_start", message } });
    for (const block of content)
      emit({ type: "assistant", message: { ...message, content: [block] } });
    emit({
      type: "stream_event",
      event: { type: "message_delta", usage: { ...usage, output_tokens: 3 } },
    });
  }
  emit({ type: "system", subtype: "init" });
  async function call(name, args) {
    const id = `toolu_${process.pid}_${responses}`;
    respond([
      { type: "thinking", thinking: `Use ${name}.` },
      { type: "tool_use", id, name: `mcp__tangow__${name}`, input: args },
    ]);
    const result = await rpc("tools/call", { name, arguments: args });
    emit({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: id, content: result.content }] },
    });
    return result;
  }
  const input = JSON.parse(await text(process.stdin)).message.content[0].text;
  if (input.includes("Pick a city.") || input.includes("Paris")) {
    assert.equal(option("--effort"), "high");
    assert.equal(key, "sk-ant-test-member");
    assert.equal(realpathSync(home), process.cwd());
    assert(!existsSync(marker));
  } else {
    assert(!args.includes("--effort"));
    assert.equal(key, undefined);
    assert.notEqual(realpathSync(home), process.cwd());
    assert(existsSync(marker));
  }
  const helperTask =
    input.includes("Check with a helper.") || input.includes("Check earlier work.");
  assert.equal(option("--model"), helperTask ? "opus" : "haiku");
  let result = "Done.";
  if (input.includes("Check earlier work.")) {
    await call("search_runs", { query: "earlier" });
    // A response that reaches no Tangow tool, as when the CLI rejects a call itself: the next
    // request goes out right away.
    respond([{ type: "text", text: "Looking." }]);
    result = "Checked.";
  } else if (input.includes("Check with a helper.")) {
    const answer = await call("run_subagent", {
      category: "everyday",
      name: "Checker",
      task: "Check earlier work.",
    });
    assert.equal(answer.content[0].text, "Checked.");
    await call("message_user", { message: "Finished." });
  } else if (input.includes("Look up the itinerary.")) {
    const reply = await call("search_runs", { query: "itinerary" });
    const { userMessages } = JSON.parse(reply.content[0].text);
    await call("message_user", {
      message: userMessages?.some((text) => text.includes("Include the train."))
        ? "Train included."
        : "No updates.",
    });
  } else if (input.includes("Publish the plan.")) {
    // The approval pause ends this CLI; a later attempt reads how the call came out.
    if (input.includes("published") || input.includes("User denied"))
      await call("message_user", { message: "Done." });
    else await call("publish_note", { title: "Plan" });
  } else if (input.includes("Paris")) {
    await call("message_user", { message: "Selected." });
  } else {
    await call("ask_user", { message: "Which city?", options: ["Paris", "Lyon"] });
  }
  respond([{ type: "text", text: result }]);
  console.log(
    JSON.stringify({
      type: "result",
      is_error: false,
      result,
      usage: {
        input_tokens: 10,
        output_tokens: 1,
        cache_read_input_tokens: 90,
        cache_creation_input_tokens: 5,
      },
    }),
  );
}
