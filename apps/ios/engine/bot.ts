import type { Bot, BotActivityOutput, RunActivityRow, RunRecap } from "@tangow/contracts";
import {
  BOT_DESCRIPTION_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
  BOT_TITLE_MAX_LENGTH,
  characterById,
} from "@tangow/contracts";
import type { ActivityRead } from "@tangow/core";
import {
  dayMarkers,
  foldActivity,
  isActive,
  isWorkingStatus,
  recapView,
  reduceActivity,
  runTitle,
} from "@tangow/core";
import { t } from "./text.js";
import { unwrap, wire } from "./wire.js";

export function botRequest(path: string, botId: string, args: Record<string, string>) {
  switch (path) {
    case "memory/providerConfig":
      return wire(path, {});
    case "bots/update":
      return wire(path, {
        botId,
        ...args,
        ...(args.memoryScope === "" ? { memoryScope: null } : {}),
      });
    case "bots/activity":
      return wire(path, { botId, cursor: args.cursor ? JSON.parse(args.cursor) : undefined });
    case "scratchpad/remove":
    case "scratchpad/update":
    case "memory/update":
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
    detail: {
      done: t("Done"),
      failed: t("Failed"),
      cancelled: t("Cancelled"),
      running: t("Running"),
      waiting: t("Waiting"),
    }[word],
    stop: row.trigger === "helper" && isActive(row.status),
    reason:
      word === "failed"
        ? row.failureKind === "missing_model"
          ? t("No model connected")
          : row.failureKind === "computer"
            ? t("Computer unavailable")
            : row.failureKind === "provider"
              ? t("Model error")
              : null
        : null,
    helper: row.trigger === "helper",
    source: row.sourceMessageId,
    group: row.groupId,
  };
}

export function botReply(path: string, raw: string, context: Record<string, string>) {
  if (path === "memory/providerConfig") return JSON.stringify(unwrap(raw) != null);
  if (path === "bots/get" || path === "bots/update") {
    const bot = unwrap<Bot>(raw);
    return JSON.stringify({
      limits: {
        name: BOT_NAME_MAX_LENGTH,
        title: BOT_TITLE_MAX_LENGTH,
        description: BOT_DESCRIPTION_MAX_LENGTH,
      },
      memoryScope: bot.memoryScope ?? "",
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
    const days = dayMarkers(foldActivity(read.entries), zone).map((day) => ({
      id: day.day ?? "",
      time: day.at,
      rows: day.items.map((item) => {
        switch (item.kind) {
          case "run":
            return run(item.row);
          case "folded":
            return {
              id: "fold-" + item.runs[0]?.runId,
              title: item.name ?? t("Routine"),
              runs: item.runs.map(run),
            };
          case "bot_created":
            return {
              id: "bot-" + item.botId,
              time: item.createdAt,
              title: t("{name} created", { name: item.botName }),
            };
          default:
            return {
              id: "routine-" + item.routineId,
              time: item.createdAt,
              title: item.routineName,
              detail: item.byBotName
                ? t("Routine created by {by}", { by: item.byBotName })
                : t("Routine created"),
            };
        }
      }),
    }));
    return JSON.stringify({
      days,
      previous: JSON.stringify(read),
      cursor: read.next ? JSON.stringify(read.next) : null,
    });
  }
  if (path === "runs/recap") {
    const view = recapView(
      { kind: "ready", recap: unwrap<RunRecap>(raw) },
      { failed: context.state === "failed", sourceMessageId: context.source || null },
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
