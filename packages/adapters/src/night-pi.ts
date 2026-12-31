import type { AgentTool } from "@earendil-works/pi-agent-core";
import { runAgentLoop } from "@earendil-works/pi-agent-core";
import { normalizeContext } from "@earendil-works/pi-ai";
import { createMcpToolName } from "@earendil-works/pi-mcp";
import type { AgentRunRequest, AgentRuntimeEvent } from "@tangow/adapter-kit";
import { guestRuntimeModel, streamRunModel } from "./pi-run-model.js";
import { billedPromptTokens } from "./pi-runtime-limits.js";

// Run the Pi loop on the controller. No guest, native tools, files or computer lease.
export async function nightPi(
  request: AgentRunRequest,
  signal: AbortSignal,
  record: (event: AgentRuntimeEvent) => Promise<void>,
) {
  const model = guestRuntimeModel(request.model);
  // Some model APIs limit tool names to 64 characters. Keep the original for dispatch.
  const tools: AgentTool[] = request.tools.map(({ name, description, inputSchema }) => ({
    name: name.length > 64 ? createMcpToolName("tangow", name) : name,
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
  await runAgentLoop(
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
    async (event) => {
      signal.throwIfAborted();
      if (event.type !== "message_end" || event.message.role !== "assistant") return;
      const message = event.message;
      await record({
        type: "usage",
        ...billedPromptTokens(message.usage),
        provider: model.provider,
        model: model.id,
      });
      if (
        message.stopReason === "error" ||
        message.stopReason === "aborted" ||
        message.stopReason === "length"
      )
        throw new Error("Incomplete memory run");
    },
    signal,
    (_, context) =>
      streamRunModel(request.model, context, { signal, sessionId: request.runId }).stream,
  );
  await record({ type: "done" });
}
