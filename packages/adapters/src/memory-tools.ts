import type { AgentRunModel, ConnectorTool } from "@tangow/adapter-kit";
import { isPrivateOpenAiCompatibleHostname } from "./openai-compatible-url.js";
import { LOCAL_PROVIDER_ID } from "./pi-local-provider.js";

export function localMemoryOnly(model: AgentRunModel): boolean {
  return (
    model.provider === LOCAL_PROVIDER_ID ||
    Boolean(model.baseUrl && isPrivateOpenAiCompatibleHostname(new URL(model.baseUrl).hostname))
  );
}

export function memoryInstructions(
  tool: (name: string) => string,
  {
    rememberExposed,
    scratchpadExposed,
    userRemember,
  }: {
    rememberExposed?: boolean;
    scratchpadExposed?: boolean;
    userRemember?: boolean;
  },
): string {
  const remember = tool("remember");
  const scratchpad = scratchpadExposed
    ? `Use ${tool("scratchpad_add")} / ${tool("scratchpad_update")} / ${tool("scratchpad_complete")} for open work that outlives this turn and ${tool("schedule_*")} for reminders.`
    : "";
  if (!rememberExposed) return scratchpad;
  return [
    `${remember} holds what stays true about the person or their work${scratchpadExposed ? ", and the scratchpad holds open work still to do" : ""}.`,
    `After each correction, repeated request or rewrite, ask what it reveals about the person beyond this request. If it will help later, call ${remember} this turn without being asked and still do the work.`,
    "One clear correction is enough. A passing hint needs repetition. Decisions, facts and changes count even in passing. Skip one-off edits.",
    userRemember
      ? 'Use about: "user" for lessons useful to all their bots. Keep project details and anything in doubt with this bot.'
      : "",
    "Never save guesses, questions, someone else's needs, passing moods, another bot's unconfirmed claims, secrets or sensitive information (health, religion, politics, sexual orientation, personal finances).",
    scratchpad,
  ]
    .filter(Boolean)
    .join(" ");
}

export function memoryToolUnavailable(
  name: string,
  run: { memoryDisabled: boolean; trigger: string; originTrigger?: string; userReplied?: boolean },
): boolean {
  if (run.memoryDisabled) return name === "remember" || name.startsWith("scratchpad_");
  return (
    (run.originTrigger ?? run.trigger) === "bot_message" && !run.userReplied && name === "remember"
  );
}

export function rememberForRun(
  tool: ConnectorTool,
  options: { teamRemember?: boolean; userRemember?: boolean },
): ConnectorTool {
  if (tool.name !== "remember") return tool;
  const properties = { ...(tool.inputSchema.properties as Record<string, unknown>) };
  if (options.userRemember) {
    properties.about = {
      type: "string",
      enum: ["user"],
      description:
        'Use "user" for a lesson about the person that will help all their bots in this space. Omit for this bot. Ignores path.' +
        (options.teamRemember ? " Cannot be combined with team." : ""),
    };
  }
  if (options.teamRemember) {
    properties.team = {
      type: "boolean",
      description: "Save it for everyone this bot is shared with. Leave it off for personal facts.",
    };
  }
  return { ...tool, inputSchema: { ...tool.inputSchema, properties } };
}
