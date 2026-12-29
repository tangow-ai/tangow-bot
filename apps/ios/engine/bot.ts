import type {
  AccountMemoryGroup,
  AgentSkillCatalogEntry,
  Bot,
  BotActivityOutput,
  BotMcpServer,
  BotSharing,
  Me,
  MemoryObservation,
  MemoryRecord,
  NightApp,
  RunActivityRow,
  RunRecap,
  RunStatus,
  SessionEntries,
} from "@tangow/contracts";
import {
  AVATAR_CHARACTERS,
  BOT_DESCRIPTION_MAX_LENGTH,
  BOT_INSTRUCTIONS_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
  BOT_TITLE_MAX_LENGTH,
  characterById,
} from "@tangow/contracts";
import type { ActivityRead } from "@tangow/core";
import {
  botModelKey,
  canOpenBotSharing,
  channelMemoryGroup,
  choosePrimaryBot,
  connectorKey,
  dayMarkers,
  declareApp,
  filterSkillList,
  foldActivity,
  givableSkills,
  isWorkingStatus,
  legacyMemoryGroups,
  memoryGroupLines,
  memorySaveInput,
  parseModelOptionKey,
  parseSkillMd,
  recapView,
  reduceActivity,
  runDetails,
  runTitle,
  shareableApps,
  shareWithPerson,
  shareWithSpace,
  showsTeamMemory,
} from "@tangow/core";
import { canStopTask, failureReason, isBackgroundTask, stateWord } from "expo-bot-activity";
import {
  memoryAppNames,
  memoryDate,
  memoryOrigin,
  nightAppSwitchLabel,
} from "../../../packages/chat-ui/src/memory.js";
import { exchange, transcript } from "./conversation.js";
import { factsView } from "./follow.js";
import { routineReply } from "./routines.js";
import { getActiveUiLocale, t } from "./text.js";
import { unwrap, wire } from "./wire.js";

function botAccess(isShared = false) {
  return { shared: isShared, canShareAsPrimary: canOpenBotSharing({ isShared }, true) };
}

// JavaScriptCore drains promises when the call returns. Read the decision on reentry.
export function primaryDecision(isShared: boolean, refusal: string) {
  let decision: string | undefined;
  void choosePrimaryBot({ isShared }, async () => {
    if (refusal) throw new Error(refusal);
  }).then(
    (result) => {
      decision = result;
    },
    () => {
      decision = "failed";
    },
  );
  return () => decision;
}

export function botRequest(path: string, botId: string, args: Record<string, string>) {
  switch (path) {
    case "bots/setPrimary":
      return wire(path, { botId, stopSharing: args.stopSharing === "true" || undefined });
    case "bots/share": {
      if (args.stop === "true") return wire(path, { botId, ...shareWithSpace(false) });
      const current: BotSharing = JSON.parse(args.sharing!);
      const enabled = args.enabled === "true";
      const next = args.app
        ? declareApp(current, JSON.parse(args.app), enabled)
        : args.person
          ? shareWithPerson(current, args.person, enabled)
          : shareWithSpace(enabled);
      return wire(path, { botId, ...next });
    }
    case "agentSkills/setAccess":
      return wire(path, {
        skillId: args.skillId,
        bots: [{ botId, enabled: args.enabled === "true" }],
      });
    case "spaces/members":
    case "agentSkills/get":
    case "agentSkills/update":
    case "agentSkills/remove":
      return wire(path, args);
    case "memory/setNightRead":
      return wire(path, { id: args.id, kind: args.kind, nightRead: args.nightRead === "true" });
    case "memory/promoteObservation":
    case "memory/dismissObservation":
      return wire(path, { id: args.id });
    case "memory/nightApps":
    case "memory/observations":
    case "memory/account":
    case "spaces/list":
    case "connections/list":
    case "connections/catalog":
    case "mcp/servers/list":
    case "me":
    case "voice/voices":
    case "agentSkills/list":
      return wire(path, {});
    case "bots/update": {
      if ("model" in args) {
        const pair = parseModelOptionKey(args.model!);
        return wire(path, {
          botId,
          modelProvider: pair?.provider ?? null,
          modelId: pair?.modelId ?? null,
          thinkingLevel: null,
        });
      }
      for (const field of ["autoSpeak", "chattyReplies", "notifyOnFinish"]) {
        if (field in args) return wire(path, { botId, [field]: args[field] === "true" });
      }
      for (const field of ["voiceId", "thinkingLevel"]) {
        if (field in args) return wire(path, { botId, [field]: args[field] || null });
      }
      return wire(path, { botId, ...args });
    }
    case "memory/list":
      return wire(path, botId ? { botId } : { scope: "user" });
    case "memory/listRecords":
      if (args.groupId) return wire(path, { groupId: args.groupId });
      return wire(path, botId ? { botId, removed: args.removed === "true" || undefined } : {});
    case "memory/restore":
      return wire(path, { id: args.id });
    case "memory/delete":
      if (args.groupId) return wire(path, { id: args.id, groupId: args.groupId });
      return wire(path, { id: args.id, ...(!botId && { account: true }) });
    case "memory/save":
      return wire(path, memorySaveInput(args.text!, args.id, args.groupId, args.spaceId));
    case "memory/update": {
      const revision = Number(args.revision);
      if (!Number.isSafeInteger(revision) || revision < 1) throw Error();
      return wire(path, {
        documentId: args.documentId,
        content: args.content,
        revision,
        ...(!botId && { account: true }),
      });
    }
    case "messaging/status":
      return wire(path, {});
    case "routines/create":
      return wire(path, { botId, timezone: args.zone, ...JSON.parse(args.patch!) });
    case "routines/update":
      return wire(path, { routineId: args.routineId, ...JSON.parse(args.patch!) });
    case "routines/remove":
    case "routines/testRun":
      return wire(path, args);
    case "runs/entries":
      return wire(path, { runId: args.runId });
    case "sessions/entries":
      return wire(path, { sessionId: args.sessionId });
    case "threads/peerMessages":
      return wire(path, { botId, peerBotId: args.peer, before: args.before });
    case "bots/activity":
      return wire(path, {
        botId,
        routineId: args.routineId,
        cursor: args.cursor ? JSON.parse(args.cursor) : undefined,
      });
    case "scratchpad/remove":
    case "scratchpad/update":
    case "runs/stop":
    case "runs/recap":
      return wire(path, args);
    default:
      return wire(path, { botId, ...args });
  }
}

function run(row: RunActivityRow) {
  const word =
    row.status === "completed"
      ? "done"
      : row.status === "failed"
        ? "failed"
        : row.status === "cancelled"
          ? "cancelled"
          : isWorkingStatus(row.status)
            ? "running"
            : "waiting";
  return {
    id: row.runId,
    title: runTitle(row, { routine: t("Routine"), message: t("Message") }),
    time: row.createdAt,
    state: word,
    status: row.status,
    detail: stateWord(word),
    stop: canStopTask(row),
    reason: word === "failed" ? failureReason(row.failureKind) : null,
    helper: isBackgroundTask(row),
    source: row.sourceMessageId,
    group: row.groupId,
  };
}

export function botReply(path: string, raw: string, context: Record<string, string>) {
  if (path === "threads/peerMessages") return JSON.stringify(exchange(raw, context));
  if (path === "runs/entries" && context.facts && context.key) {
    const details = runDetails(unwrap<SessionEntries>(raw).entries, context.facts);
    return details ? factsView(context.key, details) : "null";
  }
  if (path === "sessions/entries" || path === "runs/entries") return transcript(raw, context);
  if (path === "me" && context.review) {
    const me = unwrap<Me>(raw);
    // useNightReview owns a React effect. Swift schedules reads while the page is visible.
    const running = !!(me.dreamOn && me.nightStartedAt && !me.nightEndedAt);
    const failed = !!(me.dreamOn && !running && me.nightFailed);
    return JSON.stringify({
      enabled: me.dreamOn,
      running,
      failed,
      model: me.nightModel
        ? botModelKey({ ...me.nightModel, modelProvider: me.nightModel.provider })
        : "",
      date:
        me.dreamOn && !failed && me.nightEndedAt
          ? memoryDate(me.nightEndedAt, getActiveUiLocale(), me.timezone ?? null)
          : null,
    });
  }
  if (path === "memory/listRecords" && context.removed) {
    return JSON.stringify(
      unwrap<MemoryRecord[]>(raw).flatMap(({ id, text, endedAt, scope }) =>
        endedAt && scope === "bot"
          ? [{ id, text, date: memoryDate(endedAt, getActiveUiLocale()) }]
          : [],
      ),
    );
  }
  if (path === "memory/nightApps") {
    const groups = new Map<string, NightApp[]>();
    for (const app of unwrap<NightApp[]>(raw)) {
      const group = groups.get(app.spaceId);
      if (group) group.push(app);
      else groups.set(app.spaceId, [app]);
    }
    return JSON.stringify(
      [...groups].map(([id, apps]) => {
        const label = groups.size > 1 ? apps[0]!.space : undefined;
        return {
          id,
          label,
          apps: apps.map((app) => ({ ...app, label: nightAppSwitchLabel(app, label) })),
        };
      }),
    );
  }
  if (path === "memory/observations") {
    return JSON.stringify(
      unwrap<MemoryObservation[]>(raw).map(({ id, text, apps, firstSeenAt }) => ({
        id,
        text,
        names: memoryAppNames(apps),
        date: memoryDate(firstSeenAt, getActiveUiLocale()),
      })),
    );
  }
  if (path === "memory/listRecords" && !context.groupId) {
    return JSON.stringify(unwrap<MemoryRecord[]>(raw).map(recordWithOrigin));
  }
  if (path === "memory/account" || path === "memory/listRecords") {
    const legacy = context.records
      ? unwrap<{ current: { id: string; name: string } }>(raw).current
      : null;
    const groups = context.groupId
      ? [channelMemoryGroup(unwrap(raw))]
      : legacy
        ? legacyMemoryGroups(legacy, unwrap(context.records!), unwrap(context.notes!))
        : unwrap<AccountMemoryGroup[]>(raw);
    return JSON.stringify(
      groups.map((group) => ({
        spaceId: group.spaceId,
        spaceName: group.spaceName,
        legacySpace: legacy?.id,
        preview: memoryGroupLines(group, false).visible.length,
        lines: memoryGroupLines(group, true).visible.map((line) =>
          "text" in line
            ? { id: line.id, record: recordWithOrigin(line) }
            : { id: line.id, note: { ...line, legacySpace: legacy?.id } },
        ),
      })),
    );
  }
  if (path.startsWith("routines/")) return JSON.stringify(routineReply(path, raw, context));
  if (path === "agentSkills/list") {
    const entries = unwrap<AgentSkillCatalogEntry[]>(raw);
    const list = context.share
      ? givableSkills(entries)
      : filterSkillList(entries, { botId: context.botId! });
    return JSON.stringify(
      list.sort((a, b) => Number(a.source === "builtin") - Number(b.source === "builtin")),
    );
  }
  if (path === "bots/share" || path === "bots/sharing") {
    const state = unwrap<BotSharing>(raw);
    return JSON.stringify({
      access: botAccess(state.visibility !== "private"),
      visibility: state.visibility,
      showEmptyTeam: showsTeamMemory(state, []),
      userIds: state.userIds,
      keys: state.connectors.map(connectorKey),
      snapshot: JSON.stringify(state),
    });
  }
  if (path === "mcp/assignments/list") {
    const given = new Set(unwrap<BotMcpServer[]>(raw).map((a) => a.serverId));
    const state: BotSharing = JSON.parse(context.sharing!);
    return JSON.stringify(
      shareableApps(
        JSON.parse(context.rows!),
        JSON.parse(context.catalog!),
        { all: JSON.parse(context.servers!), given },
        state.connectors,
        t("Deleted"),
      ).map((app) => ({ id: app.key, name: app.name, value: JSON.stringify(app) })),
    );
  }
  if (["connections/list", "connections/catalog", "mcp/servers/list"].includes(path))
    return JSON.stringify(JSON.stringify(unwrap(raw)));
  if (path === "bots/get" || path === "bots/update" || path === "bots/setComputer") {
    const bot = unwrap<Bot>(raw);
    return JSON.stringify({
      limits: {
        name: BOT_NAME_MAX_LENGTH,
        title: BOT_TITLE_MAX_LENGTH,
        instructions: BOT_INSTRUCTIONS_MAX_LENGTH,
        description: BOT_DESCRIPTION_MAX_LENGTH,
      },
      settings: {
        instructions: bot.instructions ?? "",
        model: botModelKey(bot),
        thinkingLevel: bot.thinkingLevel ?? "",
        voiceId: bot.voiceId ?? "",
        autoSpeak: String(!!bot.autoSpeak),
        chattyReplies: String(!!bot.chattyReplies),
        notifyOnFinish: String(!!bot.notifyOnFinish),
        computerMode: bot.computerMode ?? "team",
        avatarCharacter: characterById(bot.avatarCharacter).id,
      },
      characters: ["ball", "capsule", "block"].flatMap((shape) =>
        AVATAR_CHARACTERS.filter((c) => c.shape === shape).map(({ id, name }) => ({ id, name })),
      ),
      spaceId: bot.spaceId ?? "",
      configured: !!bot.webhookConfigured,
      archived: !!bot.archivedAt,
      owner: bot.isOwner === true,
      access: botAccess(bot.isShared),
      topLevel: bot.isOwner === true && !bot.parentBotId,
      name: bot.name,
      title: bot.title ?? "",
      description: bot.description ?? "",
      avatar: characterById(bot.avatarCharacter).id,
      status: bot.status ?? "",
      working: isWorkingStatus(bot.status),
      readOnly: bot.archivedAt != null || bot.isOwner === false,
    });
  }
  if (path === "bots/activity") {
    const { previous, zone, earlier } = context;
    const old: ActivityRead = previous ? JSON.parse(previous) : { kind: "loading" };
    const read = reduceActivity(old, {
      type: earlier ? "earlier" : "first",
      page: unwrap<BotActivityOutput>(raw),
    });
    if (!zone || read.kind !== "ready") throw Error();
    const days = dayMarkers(foldActivity(read.entries, { fold: !context.routineId }), zone).map(
      (day) => ({
        id: day.day ?? "",
        time: day.at,
        rows: day.items.map((item) => {
          switch (item.kind) {
            case "run":
              return run(item.row);
            case "folded":
              return {
                id: `fold-${item.runs.at(-1)?.runId}`,
                title: item.name ?? t("Routine"),
                runs: item.runs.map(run),
              };
            case "bot_created":
              return {
                id: `bot-${item.botId}`,
                creation: true,
                time: item.createdAt,
                title: t("{name} created", { name: item.botName }),
              };
            default:
              return {
                id: `routine-${item.routineId}`,
                time: item.createdAt,
                title: item.routineName,
                routineId: item.routineId,
                detail: item.byBotName
                  ? t("Routine created by {by}", { by: item.byBotName })
                  : t("Routine created"),
              };
          }
        }),
      }),
    );
    return JSON.stringify({
      days,
      previous: JSON.stringify(read),
      cursor: read.next ? JSON.stringify(read.next) : null,
    });
  }
  if (path === "runs/recap") {
    const view = recapView(
      { kind: "ready", recap: unwrap<RunRecap>(raw) },
      {
        status: context.status as RunStatus,
        sourceMessageId: context.source || null,
      },
    );
    return JSON.stringify({
      text:
        view.body.kind === "text"
          ? view.body.text
          : view.body.kind === "no_report"
            ? t("No report")
            : "",
      jump: view.jumpTo,
    });
  }
  return JSON.stringify(unwrap(raw));
}

export function skillIssue(text: string) {
  const result = parseSkillMd(text);
  return JSON.stringify("error" in result ? result.error : null);
}

function recordWithOrigin(record: MemoryRecord) {
  return { ...record, origin: memoryOrigin(record) };
}
