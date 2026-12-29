import type { AgentTool } from "@earendil-works/pi-agent-core";
import { agentLoop } from "@earendil-works/pi-agent-core";
import { normalizeContext } from "@earendil-works/pi-ai";
import type { AgentRunRequest, AgentRuntimeEvent } from "@tangow/adapter-kit";
import { guestRuntimeModel, streamRunModel } from "./pi-run-model.js";
import { billedPromptTokens } from "./pi-runtime-limits.js";

// Run the Pi loop on the controller. No guest, native tools, files or computer lease.
export async function* nightPi(
  request: AgentRunRequest,
  signal: AbortSignal,
): AsyncGenerator<AgentRuntimeEvent> {
  const model = guestRuntimeModel(request.model);
  const tools: AgentTool[] = request.tools.map(({ name, description, inputSchema }) => ({
    name,
    label: name,
    description,
    parameters: inputSchema,
    async execute(id, args) {
      const result = await request.executeTool!(name, args as Record<string, unknown>, id);
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: undefined };
    },
  }));
  const { messages } = normalizeContext({
    systemPrompt: request.instructions,
    messages: [],
    tools,
  });
  const events = agentLoop(
    [{ role: "user", content: request.prompt, timestamp: Date.now() }],
    { messages, tools },
    {
      model,
      convertToLlm: (messages) =>
        messages.filter(
          (m) =>
            m.role === "user" ||
            m.role === "assistant" ||
            m.role === "system" ||
            m.role === "toolResult",
        ),
    },
    signal,
    (_, context) =>
      streamRunModel(request.model, context, { signal, sessionId: request.runId }).stream,
  );
  for await (const event of events) {
    if (event.type !== "message_end" || event.message.role !== "assistant") continue;
    const message = event.message;
    yield {
      type: "usage",
      ...billedPromptTokens(message.usage),
      provider: model.provider,
      model: model.id,
    };
    if (
      message.stopReason === "error" ||
      message.stopReason === "aborted" ||
      message.stopReason === "length"
    )
      throw new Error("Incomplete memory run");
  }
  signal.throwIfAborted();
  yield { type: "done" };
}
