import { AppBootstrapSchema, ThreadSnapshotSchema } from "@tangow/contracts";

const user = { id: "reader", name: "Reader", email: "reader@example.test", emailVerified: true };
export const auth = {
  user,
  session: { userId: user.id, id: "session", expiresAt: "2099-01-01T00:00:00Z" },
};

const timestamp = (seq) => new Date(Date.UTC(2026, 8, 17, 9, seq)).toISOString();
const bots = ["Alpha", "Bravo"].map((id) => ({
  id,
  name: id,
  spaceId: "personal",
  isOwner: true,
  threadId: `thread-${id}`,
  title: "",
  description: "",
  instructions: "",
  color: "blue",
  avatarCharacter: "dan",
  shapeSeed: null,
  notifyOnFinish: false,
  sectionId: null,
  archivedAt: null,
  unread: false,
  parentBotId: null,
  memoryScope: null,
  preview: "",
  status: "idle",
  computerMode: "team",
  updatedAt: timestamp(0),
  createdAt: timestamp(0),
  voiceId: null,
  autoSpeak: false,
  chattyReplies: false,
  modelProvider: null,
  modelId: null,
  thinkingLevel: null,
  teamChatAmbientEnabled: false,
  teamChatRules: "",
  webhookConfigured: false,
  spawnKey: null,
}));

function snapshot(botId, count) {
  // Mirror the API's 200-entry page, including its cursor when the new message pushes one out.
  const entries = Array.from({ length: count }, (_, seq) => {
    const assistant = seq % 2 === 1;
    const label = `${botId} update ${seq}`;
    const text = assistant
      ? `**${label}** on the project.\n\n- Review the report\n- Finish the next item\n- Check the result with \`test\``
      : label;
    const blocks = [{ kind: "text", text }];
    return {
      id: `${botId}-${seq}`,
      botId,
      seq,
      ts: timestamp(seq),
      parentId: seq ? `${botId}-${seq - 1}` : null,
      ...(assistant
        ? { type: "assistant.text", runId: `${botId}-run-${seq}`, payload: { blocks } }
        : { type: "user.message", payload: { source: "app", blocks } }),
    };
  }).slice(-200);
  return ThreadSnapshotSchema.parse({
    botId,
    threadId: `thread-${botId}`,
    entries,
    cursor: count - 1,
    olderCursor: entries[0].parentId ? entries[0].id : null,
    progress: [],
    run: null,
    backgroundTasks: [],
  });
}

export function fixtures(count) {
  const space = {
    id: "personal",
    name: "Personal",
    isDefault: true,
    hasContent: true,
    bots,
    groups: [],
    botSections: [],
    externalConversations: [],
    directMessages: { position: null, hidden: false },
    pending: [],
  };
  const bootstrap = AppBootstrapSchema.parse({
    me: {
      userId: user.id,
      email: user.email,
      name: user.name,
      spaceId: space.id,
      isDeploymentOwner: true,
      needsModel: false,
      needsOnboarding: false,
      primaryBotId: null,
      primarySpaceId: null,
      defaultProvider: null,
      defaultModel: null,
      sandboxProvider: "fake",
      avatarStyle: "robot",
      timezone: "UTC",
      locale: "en",
    },
    spaces: [space],
    bots,
    botSections: [],
    groups: [],
    archivedBots: [],
    archivedGroups: [],
    routines: [],
    thread: snapshot("Alpha", count),
  });
  return {
    updated: snapshot("Alpha", count + 1),
    bravo: snapshot("Bravo", count),
    responses: {
      bootstrap,
      "spaces/list": { current: space, spaces: bootstrap.spaces },
      "preferences/update": bootstrap.me,
      "threads/markRead": { ok: true },
      "computer/updates": [],
      "memory/providerConfig": null,
      "messaging/status": { enabled: false, providers: [], openSignup: false, identities: [] },
      "voice/status": {
        configured: false,
        ready: false,
        transcribe: false,
        provider: null,
        voiceId: "",
      },
      "agentSkills/list": [],
      "routines/list": [],
      "skills/list": [],
      "connections/list": [],
      "connections/catalog": [],
      "artifacts/list": [],
    },
  };
}
