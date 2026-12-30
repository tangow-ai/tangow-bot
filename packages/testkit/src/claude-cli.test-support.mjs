import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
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
  const url = JSON.parse(option("--mcp-config")).mcpServers.tangow.url;
  async function rpc(method, params) {
    const res = await fetch(url, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const { result, error } = await res.json();
    // A wake that already prepared its draft reads this refusal and ends.
    const ended = result?.content?.[0]?.text?.endsWith("End with no reply.");
    assert(!error && (!result.isError || ended), JSON.stringify(error ?? result));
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
  // The input stays open: each line is a message of the conversation, and the result ends it.
  const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const nextMessage = async () => {
    const { value } = await lines.next();
    return value && JSON.parse(value).message.content;
  };
  const [{ text: input }, ...photos] = await nextMessage();
  // Only the web search is ever native, and it replaces Tangow's own.
  const listed = (await rpc("tools/list", {})).tools.map((tool) => tool.name);
  const webSearch = option("--tools") === "WebSearch";
  if (!webSearch) assert.equal(option("--tools"), "");
  assert.equal(option("--allowedTools"), webSearch ? "mcp__tangow,WebSearch" : "mcp__tangow");
  assert(!listed.includes("web_search"));
  const instructions = readFileSync(option("--system-prompt-file"), "utf8");
  assert(!instructions.includes("mcp__tangow__web_search"));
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
  const helperTask = ["Check with a helper.", "Check earlier work.", "trains"].some((part) =>
    input.includes(part),
  );
  const formTask = input.includes("Fill in the form");
  if (!formTask) assert.equal(option("--model"), helperTask ? "opus" : "haiku");
  let result = "Done.";
  if (input.includes("Reach the usage limit.")) {
    // The real CLI ends only once its input is closed, after a failure too.
    emit({ type: "result", is_error: true, result: "You've hit your limit" });
    await nextMessage();
    process.exit(1);
  }
  const finish = () =>
    emit({
      type: "result",
      is_error: false,
      result,
      usage: {
        input_tokens: 10,
        output_tokens: 1,
        cache_read_input_tokens: 90,
        cache_creation_input_tokens: 5,
      },
    });
  if (input.includes("Give up on the lookup.")) {
    // The real CLI can end its turn while a tool it stopped waiting for still runs.
    const late = call("look_up", {});
    finish();
    assert.equal(await nextMessage(), undefined);
    await late;
    process.exit(0);
  }
  if (input.includes("Write the brief.")) {
    await call("look_up", {});
    await call("look_up", {});
    // Read after the final answer, the message sent meanwhile gets a turn and a result of its own.
    result = JSON.stringify({ version: 1, results: ["Brief written."], references: [] });
    finish();
    assert((await nextMessage())[0].text.includes("Is this one better?"));
    result = JSON.stringify({ version: 1, results: ["Photo judged."], references: [] });
    finish();
    process.exit(0);
  }
  if (input.includes("<previous_wakes>")) {
    await call("message_user", { message: "The team needs a date." });
    await call(
      listed.find((name) => name.endsWith("__acme_send_mail")),
      {
        to: "team@example.test",
        subject: "Schedule",
        body: "Friday works.",
      },
    );
  } else if (input.includes("Can I tile this?")) {
    await call("message_user", { message: `Photos seen: ${photos.length}.` });
  } else if (input.includes("Fill in the form by hand.")) {
    const look = listed.includes("computer_observe") && (await call("computer_observe", {}));
    result = JSON.stringify({ listed, saw: look ? look.content.map((part) => part.type) : [] });
  } else if (formTask) {
    await call("run_subagent", {
      category: "everyday",
      name: "Form",
      helper: "computer-use",
      task: "Fill in the form by hand.",
    });
    await call("message_user", { message: JSON.stringify(listed) });
  } else if (input.includes("Check earlier work.")) {
    await call("search_runs", { query: "earlier" });
    // A response that reaches no Tangow tool, as when the CLI rejects a call itself: the next
    // request goes out right away.
    respond([{ type: "text", text: "Looking." }]);
    result = "Checked.";
  } else if (input.includes("Ask a helper for trains.")) {
    await call("run_subagent", { category: "everyday", name: "Finder", task: "Find trains." });
    await call("message_user", { message: "Hourly." });
  } else if (input.includes("Find trains.")) {
    assert(webSearch);
    const id = `toolu_search_${process.pid}`;
    respond([{ type: "tool_use", id, name: "WebSearch", input: { query: "trains" } }]);
    const content = "Links: https://example.test/";
    emit({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: id, content }] },
    });
    if (listed.includes("message_user")) await call("message_user", { message: "Hourly." });
    result = "Hourly.";
  } else if (input.includes("Check with a helper.")) {
    const answer = await call("run_subagent", {
      category: "everyday",
      name: "Checker",
      task: "Check earlier work.",
    });
    assert.equal(answer.content[0].text, "Checked.");
    await call("message_user", { message: "Finished." });
  } else if (input.includes("Look up the itinerary.")) {
    // Two calls of one response, which end together.
    const replies = await Promise.all([call("look_up", {}), call("look_up", {})]);
    // A message of the conversation is a user turn, never part of what a tool returned.
    for (const { content } of replies) assert.equal(content.length, 1);
    const prompted = input.split("Include the train.").length - 1;
    const [sent, ...sentPhotos] = prompted ? [] : await nextMessage();
    assert(prompted || sent.text.includes("Include the train."));
    const seen = photos.length + sentPhotos.filter((part) => part.source.data).length;
    await call("message_user", {
      message: `Train asked ${prompted || 1} time, photos seen: ${seen}.`,
    });
  } else if (input.includes("Publish the plan.")) {
    // The approval pause ends this CLI; a later attempt reads how the call came out.
    if (input.includes("published") || input.includes("User denied")) {
      await call("message_user", {
        message: `Done${photos.length ? " with your photo" : ""}.`,
      });
    } else {
      if (listed.includes("look_up")) await call("look_up", {});
      await call("publish_note", { title: "Plan" });
    }
  } else if (input.includes("Paris")) {
    await call("message_user", { message: "Selected." });
  } else {
    await call("ask_user", { message: "Which city?", options: ["Paris", "Lyon"] });
  }
  respond([{ type: "text", text: result }]);
  finish();
  // The real CLI answers what still waits in its input, and ends once that input is closed.
  while (await nextMessage()) await call("message_user", { message: "Asked again." });
}
