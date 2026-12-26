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
    forgetExposed,
    scratchpadExposed,
    userRemember,
  }: {
    rememberExposed?: boolean;
    forgetExposed?: boolean;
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
    "Before you reply, read everything the person has sent since your last answer, reactions included, for a lesson.",
    `When they push back on how you answered (its form, order, level, tone or completeness), the way they want it now is how they want it next time: call ${remember} first with the general rule, then do the work.`,
    `When they settle something, even with a plain yes or a reaction to what you proposed, call ${remember} with the decision itself.`,
    "Do it without being asked and without mentioning it, unless they asked you to remember it. Save only what your memory does not already say.",
    "When a new fact makes a memory false, pass its id in replaces instead of adding a second one. Keep compatible memories separate.",
    forgetExposed ? `Call ${tool("forget")} when they ask you to forget something.` : "",
    "One clear correction is enough; a mild question is only a hint, but the same kind of question coming back is a lesson.",
    "A change that comes from the item itself (its facts, its medium, the room it must fit in) is not a lesson.",
    userRemember
      ? 'Use about: "user" for what is true of the person everywhere, and about: "space" for lasting facts several of their bots need in this space only, such as who does what in the team or what a client always wants. Keep the details and decisions of one project, and anything in doubt, with this bot.'
      : "",
    "Never save guesses, questions, someone else's needs, passing moods, another bot's unconfirmed claims, secrets or, unless they ask you to remember it, sensitive information (health, religion, politics, sexual orientation, personal finances).",
    scratchpad,
  ]
    .filter(Boolean)
    .join(" ");
}

export function memoryToolUnavailable(
  name: string,
  run: {
    memoryDisabled: boolean;
    canForget?: boolean;
    trigger: string;
    originTrigger?: string;
    userReplied?: boolean;
  },
): boolean {
  if (name === "forget") return run.memoryDisabled || !run.canForget;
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
      enum: ["user", "space", "bot"],
      description:
        'Use "user" for the person everywhere or "space" for their bots in this space only. Use "bot" for this bot. Omit to keep the current level.' +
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
