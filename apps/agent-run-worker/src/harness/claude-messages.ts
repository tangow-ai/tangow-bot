import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { GuestBody, GuestRunInput, PiAiModelCall } from "@tangow/adapter-kit";
import { TANGOW_TOOL_PREFIX } from "@tangow/adapter-kit";
import {
  createAgentTextPolicy,
  describeToolActivity,
  stripModelControlTokens,
} from "@tangow/adapters/agent-text-policy";
import { guestRuntimeModel } from "@tangow/adapters/pi-run-model";
import { projectPiAi, relayedModel } from "@tangow/adapters/runtime-worker/pi-ai";
import { skillReadName } from "@tangow/adapters/volume-skills";
import { z } from "zod";
import type { HarnessHost } from "../harness.js";

export const CLAUDE_TOOLS = new Map([
  ["read", "Read"],
  ["write", "Write"],
  ["edit", "Edit"],
  ["bash", "Bash"],
  ["grep", "Grep"],
  ["find", "Glob"],
]);
const canonical = new Map([...CLAUDE_TOOLS].map(([key, value]) => [value, key]));
const toolName = (name: string) =>
  canonical.get(name) ??
  (name.startsWith(TANGOW_TOOL_PREFIX) ? name.slice(TANGOW_TOOL_PREFIX.length) : name);

const text = z.object({ type: z.literal("text"), text: z.string() });
const image = z.object({
  type: z.literal("image"),
  source: z.object({ data: z.string(), media_type: z.string() }),
});
const result = z.object({
  type: z.literal("tool_result"),
  tool_use_id: z.string(),
  is_error: z.boolean().optional(),
  content: z.union([z.string(), z.array(z.union([text, image]))]),
});
const requestSchema = z.object({
  system: z.union([z.string(), z.array(text)]).optional(),
  tools: z
    .array(
      z.object({
        name: z.string(),
        description: z.string().optional(),
        input_schema: z.record(z.string(), z.unknown()),
      }),
    )
    .default([]),
  messages: z.array(z.object({ role: z.string(), content: z.unknown() })),
});
const output = z.object({
  content: z.array(
    z.discriminatedUnion("type", [
      text,
      z.object({ type: z.literal("thinking") }),
      z.object({
        type: z.literal("toolCall"),
        id: z.string(),
        name: z.string(),
        arguments: z.record(z.string(), z.unknown()),
      }),
    ]),
  ),
  usage: z.object({
    input: z.number(),
    output: z.number(),
    cacheRead: z.number(),
    cacheWrite: z.number(),
  }),
});
type Message = PiAiModelCall["context"]["messages"][number];
type Transcript = Extract<GuestBody, { type: "transcript" }>["messages"][number];
type Answer = z.infer<typeof output>;

/** Claude Code consumes a Messages stream. Only release calls to the CLI after Tangow records them. */
function respond(res: ServerResponse, model: string, answer: Answer) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const event = (type: string, data: object) =>
    res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const { input, output, cacheRead, cacheWrite } = answer.usage;
  event("message_start", {
    message: {
      id: `msg_${randomUUID()}`,
      type: "message",
      role: "assistant",
      model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: input,
        output_tokens: 0,
        cache_read_input_tokens: cacheRead,
        cache_creation_input_tokens: cacheWrite,
      },
    },
  });
  let index = 0;
  let calls = false;
  for (const block of answer.content) {
    if (block.type === "thinking") continue;
    const tool = block.type === "toolCall";
    calls ||= tool;
    event("content_block_start", {
      index,
      content_block: tool
        ? { type: "tool_use", id: block.id, name: block.name, input: {} }
        : { type: "text", text: "" },
    });
    event("content_block_delta", {
      index,
      delta: tool
        ? { type: "input_json_delta", partial_json: JSON.stringify(block.arguments) }
        : { type: "text_delta", text: block.text },
    });
    event("content_block_stop", { index });
    index++;
  }
  event("message_delta", {
    delta: { stop_reason: calls ? "tool_use" : "end_turn", stop_sequence: null },
    usage: { output_tokens: output },
  });
  event("message_stop", {});
  res.end();
}

/** Retain the controller's original assistant messages, including provider-specific reasoning.
 * The CLI contributes its prompt, tool schemas and the results of the calls it ran. */
export function claudeMessages(
  run: GuestRunInput,
  host: HarnessHost,
  agent: string,
  cwd: string,
  skillsDir: string,
) {
  const model = guestRuntimeModel(relayedModel(run.model));
  const history = projectPiAi(run.history, run.prompt, model, run.sourceMessageId);
  const controller = new Set(run.tools.filter((t) => t.where === "controller").map((t) => t.name));
  const replayName = (name: string) =>
    controller.has(name) ? `${TANGOW_TOOL_PREFIX}${name}` : (CLAUDE_TOOLS.get(name) ?? name);
  const messages: Message[] = history.map((message) => {
    if (message.role === "assistant")
      return {
        ...message,
        content: message.content.map((block) =>
          block.type === "toolCall" ? { ...block, name: replayName(block.name) } : block,
        ),
      };
    if (message.role === "toolResult")
      return { ...message, toolName: replayName(message.toolName) };
    return { ...message };
  });
  const images = (items: GuestRunInput["images"]) =>
    items.map(({ data, mimeType }) => ({ type: "image", data, mimeType }));
  const user = (value: string, attachments: GuestRunInput["images"] = []) =>
    messages.push({
      role: "user",
      timestamp: Date.now(),
      content: [{ type: "text", text: value }, ...images(attachments)],
    });
  user(run.prompt, run.images);
  const pending = new Map<string, { name: string; args: Record<string, unknown> }>();
  const seenIds: string[] = [];
  const reminders: string[] = [];
  const policy = createAgentTextPolicy({
    ...run,
    messageUserName: `${TANGOW_TOOL_PREFIX}message_user`,
  });
  const report = (message: Transcript) =>
    host.decide({ type: "transcript", agent, dialect: "pi-ai", messages: [message] }, "recorded");
  return async (body: unknown, res: ServerResponse) => {
    const request = requestSchema.parse(body);
    if (
      controller.has("message_user") &&
      !request.tools.some((t) => t.name === `${TANGOW_TOOL_PREFIX}message_user`)
    )
      throw new Error("Claude Code could not load Tangow tools");
    const system =
      typeof request.system === "string"
        ? request.system
        : request.system?.map((b) => b.text).join("\n");
    const header: Message = {
      role: "system",
      timestamp: Date.now(),
      content: [system, run.instructions, `Skills are under ${skillsDir}/<name>/SKILL.md.`]
        .filter(Boolean)
        .join("\n\n"),
      toolsAdded: request.tools.map((t) => ({
        name: t.name,
        description: t.description ?? "",
        parameters: t.input_schema,
      })),
    };
    if (pending.size) {
      // A provider can reuse a call id in later turns. Only the newest turn answers these calls.
      for (const entry of request.messages.slice(
        request.messages.findLastIndex((m) => m.role === "assistant") + 1,
      )) {
        if (entry.role !== "user" || !Array.isArray(entry.content)) continue;
        for (const raw of entry.content) {
          if (raw.type !== "tool_result" || !pending.has(raw.tool_use_id)) continue;
          const block = result.parse(raw);
          const call = pending.get(block.tool_use_id)!;
          pending.delete(block.tool_use_id);
          const content =
            typeof block.content === "string"
              ? [{ type: "text", text: block.content }]
              : block.content.map((item) =>
                  item.type === "text"
                    ? item
                    : { type: "image", data: item.source.data, mimeType: item.source.media_type },
                );
          const message = {
            role: "toolResult" as const,
            toolCallId: block.tool_use_id,
            toolName: call.name,
            content,
            isError: block.is_error ?? false,
            timestamp: Date.now(),
          };
          messages.push(message);
          await report({ ...message, toolName: toolName(call.name) });
          if (call.name === "Read" && !message.isError) {
            const name = await skillReadName(cwd, call.args.file_path);
            if (name) await host.decide({ type: "skills.used", name }, "recorded");
          }
        }
      }
      if (pending.size) throw new Error("Claude Code did not return every tool result");
      if (agent === "root") {
        for (const prompt of reminders.splice(0)) user(prompt);
        const steering = await host.decide({ type: "steering.claim", seenIds }, "steering");
        for (const message of steering.messages) {
          seenIds.push(message.id);
          user(message.text, message.images);
        }
      }
    }
    for (;;) {
      let reply: Record<string, unknown> | undefined;
      let failed: string | undefined;
      let streamed = Promise.resolve();
      const final = await host.model(
        {
          type: "model.request",
          agent,
          dialect: "pi-ai",
          call: { context: { messages: [header, ...messages] }, options: {} },
        },
        (part) => {
          if (part.type !== "model.event") return;
          const event = part.event;
          if (event.type === "done") reply = event.message;
          if (event.type === "error")
            failed = String(event.error.errorMessage ?? "The model call failed");
          if (event.type === "text_delta")
            streamed = streamed.then(async () => {
              if (agent === "root") await host.emit({ type: "text", text: event.delta });
              else
                await host.decide({ type: "subagent.text", agent, text: event.delta }, "recorded");
            });
        },
        host.signal,
      );
      await streamed;
      if (final.type !== "model.end" || !reply)
        throw new Error(
          final.type === "error"
            ? final.message
            : (failed ?? "The model relay ended without a response"),
        );
      const answer = output.parse(reply);
      messages.push({ ...reply, role: "assistant" });
      const content = answer.content.map((block) =>
        block.type === "toolCall" ? { ...block, name: toolName(block.name) } : block,
      );
      await report({ role: "assistant", content });
      const names: string[] = [];
      for (const block of answer.content) {
        if (block.type !== "toolCall") continue;
        pending.set(block.id, { name: block.name, args: block.arguments });
        names.push(toolName(block.name));
        if (agent === "root")
          await host.emit({
            type: "progress",
            activity: true,
            text: describeToolActivity(toolName(block.name)),
          });
      }
      if (agent === "root") {
        const prompts = policy.turn({
          messageText: stripModelControlTokens(
            content.map((b) => (b.type === "text" ? b.text : "")).join(""),
          ),
          toolCallNames: names,
          hasToolResults: names.length > 0,
          paused: host.paused(),
        });
        reminders.push(...prompts.steer);
        for (const prompt of prompts.followUp) user(prompt);
        if (prompts.followUp.length) continue;
      }
      // Claude Code retries an empty stream. Tangow already decided this turn can end silently.
      if (!names.length && !content.some((block) => block.type === "text" && block.text.trim()))
        return "silent";
      respond(res, run.model.id, answer);
      return "sent";
    }
  };
}
