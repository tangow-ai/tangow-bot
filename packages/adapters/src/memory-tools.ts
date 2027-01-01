import type { AgentRunModel, ConnectorTool } from "@tangow/adapter-kit";
import type { nightApps } from "@tangow/db";
import { isPrivateOpenAiCompatibleHostname } from "./openai-compatible-url.js";
import { LOCAL_PROVIDER_ID } from "./pi-local-provider.js";

export function localMemoryOnly(model: AgentRunModel): boolean {
  return (
    model.provider === LOCAL_PROVIDER_ID ||
    Boolean(model.baseUrl && isPrivateOpenAiCompatibleHostname(new URL(model.baseUrl).hostname))
  );
}

export function rememberReminder(remember: string): string {
  return `Before replying, check whether this message says how the person wants things done from now on, beyond this one item. If it does and your memory does not already say it, call ${remember} first.`;
}

export function memoryInstructions(
  tool: (name: string) => string,
  {
    channelMemory,
    rememberExposed,
    scratchpadExposed,
    userRemember,
    memorySpaces,
  }: {
    channelMemory?: boolean;
    rememberExposed?: boolean;
    scratchpadExposed?: boolean;
    userRemember?: boolean;
    memorySpaces?: ReadonlyMap<string, string>;
  },
): string {
  const remember = tool("remember");
  const scratchpad = scratchpadExposed
    ? `Use ${tool("scratchpad_add")} / ${tool("scratchpad_update")} / ${tool("scratchpad_complete")} for open work that outlives this turn and ${tool("schedule_*")} for reminders.`
    : "";
  if (!rememberExposed) return scratchpad;
  const exclusions =
    "Never save guesses, questions, someone else's needs, passing moods, another bot's unconfirmed claims, secrets or, unless they ask you to remember it, sensitive information (health, religion, politics, sexual orientation, personal finances).";
  if (channelMemory)
    return [
      `Use ${remember} for decisions and facts this channel will need later. Save one fact per line, naming who decided when it matters. Everyone in the channel can read these memories.`,
      "Only save what was said in the channel. Never share anything known only from someone's private apps, files or memory.",
      userRemember
        ? 'To save privately instead, explicitly set about to "user", "space" or "bot".'
        : "",
      exclusions,
      scratchpad,
    ]
      .filter(Boolean)
      .join(" ");
  return [
    `${remember} holds what stays true about the person or their work${scratchpadExposed ? ", and the scratchpad holds open work still to do" : ""}.`,
    "Before you reply, read everything the person has sent since your last answer, reactions included, for a lesson.",
    `When they push back on how you answered (its form, order, level, tone or completeness), the way they want it now is how they want it next time: call ${remember} first with the general rule, then do the work.`,
    `When they settle something, even with a plain yes or a reaction to what you proposed, call ${remember} with the decision itself.`,
    "Do it without being asked and without mentioning it, unless they asked you to remember it. Save only what your memory does not already say.",
    "One clear correction is enough; a mild question is only a hint, but the same kind of question coming back is a lesson.",
    "A change that comes from the item itself (its facts, its medium, the room it must fit in) is not a lesson.",
    userRemember
      ? 'Use about: "user" for what helps nearly every bot across topics (language, home town, occupation, general work and reply preferences), and about: "space" for lasting facts several bots need in this space only, like team roles or client preferences. Keep narrow personal details with this bot, including family and household facts unless bots and memories clearly identify a family space.'
      : "",
    memorySpaces
      ? 'A lasting fact about one space goes to that space, never to "user". If you cannot tell which space, keep it with this bot.'
      : "",
    exclusions,
    scratchpad,
  ]
    .filter(Boolean)
    .join(" ");
}

export function memoryToolUnavailable(
  name: string,
  run: {
    channelRemember?: boolean;
    memoryDisabled: boolean;
    trigger: string;
    originTrigger?: string;
    userReplied?: boolean;
  },
): boolean {
  if (name === "remember" && (run.originTrigger ?? run.trigger) === "external_agent") return true;
  if (name === "remember" && run.channelRemember !== undefined) return !run.channelRemember;
  if (run.memoryDisabled) return name === "remember" || name.startsWith("scratchpad_");
  return (
    (run.originTrigger ?? run.trigger) === "bot_message" && !run.userReplied && name === "remember"
  );
}

export function memorySpaceChoices(spaces: { id: string; name: string }[]) {
  if (spaces.length < 2) return undefined;
  return memoryLabels(spaces);
}

export function memoryLabels(items: { id: string; name: string }[]) {
  const names = new Map<string, number>();
  for (const { name } of items) names.set(name, (names.get(name) ?? 0) + 1);
  const choices = new Map<string, string>();
  for (const { id, name } of items) {
    let label = name;
    if (names.get(name)! > 1) {
      label = `${name} (${id})`;
      while (names.has(label) || choices.has(label)) label += ` (${id})`;
    }
    choices.set(label, id);
  }
  return choices;
}

export function nightAppLabels(apps: Awaited<ReturnType<typeof nightApps>>) {
  const labels = memoryLabels(
    apps.map((app) => {
      const name =
        app.kind === "connection" && app.accountName
          ? `${app.accountName} · ${app.name}`
          : app.name;
      return { id: app.id, name: `${name} (${app.space})` };
    }),
  );
  const byId = new Map([...labels].map(([label, id]) => [id, label]));
  return { labels, byId };
}

export function rememberForRun(
  tool: ConnectorTool,
  options: {
    groupId?: string | null;
    teamRemember?: boolean;
    correctOtherBots?: boolean;
    userRemember?: boolean;
    memorySpaces?: ReadonlyMap<string, string>;
  },
): ConnectorTool {
  if (tool.name !== "remember") return tool;
  const properties = { ...(tool.inputSchema.properties as Record<string, unknown>) };
  const description = options.groupId
    ? "Save one lasting fact stated in this channel for everyone here. Omit the destination for new channel facts and to preserve the audience of a correction."
    : options.correctOtherBots
      ? "Correct another private bot’s memory directly, even when named. Never use message_bot for this. Call recall, then remember with only content and replaces. " +
        tool.description
      : tool.description;
  if (options.userRemember) {
    properties.about = {
      type: "string",
      enum: ["user", "space", "bot"],
      description: options.groupId
        ? 'Use "bot", "user" or "space" only for private memories.'
        : `Use "user" for core context and general preferences across topics, never personal trivia, or "space" for their bots in ${options.memorySpaces ? "one" : "this"} space only. Omit for this bot (one-off corrections, project specifics, anything in doubt) or to keep the level of the memory you replace.` +
          (options.teamRemember ? " Cannot be combined with team." : ""),
    };
  }
  if (options.memorySpaces) {
    properties.space = {
      type: "string",
      enum: [...options.memorySpaces.keys()],
      description:
        'Required only with about: "space". Use recall to find the id before correcting a fact in another space.',
    };
  }
  if (options.teamRemember) {
    properties.team = {
      type: "boolean",
      description: "Save it for everyone this bot is shared with. Leave it off for personal facts.",
    };
  }
  return { ...tool, description, inputSchema: { ...tool.inputSchema, properties } };
}
