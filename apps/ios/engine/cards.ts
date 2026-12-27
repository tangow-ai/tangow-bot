import type { MessageBlock } from "@tangow/contracts";
import {
  ASK_DRAFT_SUBJECT_MAX_LENGTH,
  ASK_DRAFT_TEXT_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
  CHOICE_DISMISSED_ANSWER_ID,
  SPAWN_BOT_INSTRUCTIONS_MAX_LENGTH,
} from "@tangow/contracts";
import type { AskCardBlock, ThreadView } from "@tangow/core";
import {
  askFormOf,
  askSettledOf,
  canEditSpawnBotCard,
  DRAFT_UNDO_MS,
  draftAddresses,
  draftCardView,
  draftChanges,
  draftFieldsError,
  draftPrimaryAction,
  draftSentLine,
  draftSentTo,
  isApprovalAskBlock,
  isSecretAskBlock,
  RECIPIENT_ROLES,
  routineCardSettlement,
  spawnBotEdits,
  spawnBotReadOnlyDetail,
  storedAnswerOf,
  takeAddresses,
  validateSpawnBotArgs,
  waitingAnswerTarget,
  withDraftEdits,
  withRole,
} from "@tangow/core";
import { askActionLabel } from "../../mobile/lib/ask-action-label.js";
import { answerLines } from "../../mobile/lib/ask-card.js";
import { questions } from "./questions.js";
import { roster } from "./roster.js";
import { t } from "./text.js";
import { wire } from "./wire.js";

type Choice = Extract<MessageBlock, { kind: "choice" }>;
type Target = ReturnType<typeof waitingAnswerTarget>;
type Field = { id: string; label: string; value: string; editable: boolean };
function result(b: AskCardBlock) {
  if (b.status !== "answered") return t("No longer active");
  if (b.routine || b.channel) {
    if (b.created?.kind === "channel") return `${t("Channel created")} · ${b.created.label}`;
    if (b.created)
      return `${b.confirms === "updated" ? t("Routine updated") : t("Routine created")} · ${b.created.label}`;
    switch (routineCardSettlement(b)) {
      case "failed":
        return t("Couldn't create");
      case "not_now":
        return t("Not now");
      case "creating":
        return t("Creating…");
      default:
        return t("Answered");
    }
  }
  const outcome = b.actions?.find((a) => a.id === b.answer)?.outcome;
  if (outcome) return outcome === "created" ? t("Created") : t("Cancelled");
  return b.answer === "allow"
    ? t("Allowed once")
    : b.answer === "always"
      ? t("Always allowed")
      : b.answer === "deny"
        ? t("Denied")
        : t("Answered");
}

/** The key captures both the target and everything being approved. An edit can keep the
 * same entry id. Never put a typed answer in it, especially for a secret. */
export function present(
  b: AskCardBlock | Choice,
  id: string,
  waiting: ThreadView["waiting"],
  group: boolean,
) {
  const target = waitingAnswerTarget(waiting, id);
  const fields: Field[] = [];
  const field = (id: string, label: string, value: string, editable: boolean) =>
    fields.push({ id, label, value, editable });
  const base = {
    fields,
    actions: [],
    kind: "approval",
    title: "",
    detail: "",
    status: "",
    key: "",
  };
  if (b.kind === "choice") {
    const status = b.answerId
      ? t("Answered: {answer}", {
          answer: b.options.find((o) => o.id === b.answerId)?.label ?? b.answerId ?? "",
        })
      : group
        ? t("No longer active")
        : "";
    return {
      ...base,
      kind: "choice",
      title: b.question,
      detail: b.subtitle ?? "",
      status,
      settled: !!b.answerId,
      checked: !!b.answerId,
      key: status ? "" : JSON.stringify({ id, b }),
      actions: status
        ? []
        : [...b.options, { id: CHOICE_DISMISSED_ANSWER_ID, label: t("Dismiss") }],
    };
  }
  const key = target && b.status !== "answered" ? JSON.stringify({ target, b }) : "";
  const card = {
    ...base,
    settled: b.status === "answered",
    reference: target ? JSON.stringify(target) : undefined,
    key,
    readonly: "",
    title: b.text,
    detail: b.detail ?? "",
  };
  if (isSecretAskBlock(b))
    return {
      ...card,
      detail: b.credential?.origin ?? "",
      kind: "secret",
      secret:
        b.purpose === "password"
          ? t("Password")
          : b.purpose === "api_key"
            ? t("API key")
            : t("Code"),
      checked: b.status === "answered",
      status: key
        ? ""
        : b.status === "answered"
          ? t("Saved")
          : t("Waiting for this bot’s response."),
    };
  const form = askFormOf(b);
  if (form) {
    if (!key) {
      const settled = askSettledOf(form, b.status === "answered" ? storedAnswerOf(form, b) : null);
      return {
        ...base,
        inactive: settled.kind === "inactive",
        line:
          settled.kind === "inactive" ? `${settled.line} · ${t("No longer active")}` : settled.line,
        bubble: answerLines(settled, t).join("\n"),
      };
    }
    return { ...card, kind: "question" };
  }
  if (!isApprovalAskBlock(b)) return null;
  // Older cards can carry a channel string instead of a proposal preview.
  if (b.channel && !Array.isArray(b.channel.bots)) return null;
  const d = b.draft;
  if (d) {
    const owner = !d.owner || d.owner.userId === roster.viewer;
    const state = draftCardView(
      { ...b, draft: d },
      { owner, canAnswer: !!key, focused: false, edited: false, pending: null },
    );
    const active = state.kind === "open" && !state.readOnly && !state.sending && key;
    const status =
      state.kind === "sent"
        ? t("Sent to {name}", { name: draftSentTo(d) })
        : state.kind === "discarded"
          ? t("Discarded")
          : state.kind === "replaced"
            ? t("Replaced")
            : state.kind === "open" && state.sending
              ? t("Sending…")
              : active
                ? ""
                : t("No longer active");
    const primary = draftPrimaryAction(d.failure, false);
    for (const role of RECIPIENT_ROLES) {
      const value = draftAddresses(d, role);
      if (value || d.fields?.[role] !== undefined)
        field(
          role,
          { to: t("To"), cc: t("Cc"), bcc: t("Bcc") }[role],
          value,
          d.fields?.[role] !== undefined,
        );
    }
    if (d.subject || d.fields?.subject)
      field("subject", t("Subject"), d.subject ?? "", !!d.fields?.subject);
    field("text", t("Message"), d.body, true);
    return {
      ...card,
      key: active || "",
      title: [d.app.name, d.app.account].filter(Boolean).join(" · "),
      owner: d.owner?.name,
      detail: d.failure?.disconnected
        ? t("{app} is disconnected.", { app: d.app.name })
        : (d.failure?.reason ?? ""),
      status,
      kind: "draft",
      reconnect: primary === "reconnect",
      undo: DRAFT_UNDO_MS,
      sentLine: draftSentLine(d),
      sentTo: state.kind === "sent" ? draftSentTo(d) : undefined,
      sentAt: state.kind === "sent" ? state.at : undefined,
      chat: d.chat,
      account: d.app.account,
      app: d.app.name,
      actions: [
        {
          id: "allow",
          label:
            primary === "reconnect"
              ? t("Reconnect {app}", { app: d.app.name })
              : primary === "try_again"
                ? t("Try again")
                : t("Send"),
        },
        { id: "deny", label: t("Discard") },
      ],
    };
  }
  if (b.channel) {
    card.title = t("Create channel?");
    card.detail = "";
  }
  const r = b.routine;
  if (r && !key) card.detail = "";
  if (r && key)
    card.detail = [r.name, r.schedule, r.prompt, r.notify ? t("Notifies you each run") : ""]
      .filter(Boolean)
      .join("\n");
  const bot = b.spawnBot;
  if (key && bot && canEditSpawnBotCard(bot, roster.viewer)) {
    field("name", t("Name"), bot.name, true);
    field("instructions", t("Instructions"), bot.instructions, true);
    card.readonly = spawnBotReadOnlyDetail(bot) ?? "";
  }
  return {
    ...card,
    checked:
      b.status === "answered" &&
      (b.routine || b.channel ? !!b.created : b.answer === "allow" || b.answer === "always"),
    kind: bot ? "bot" : r ? "routine" : b.channel ? "channel" : "approval",
    channel:
      key && b.channel
        ? {
            name: b.channel.name,
            space: b.channel.space,
            brief: b.channel.brief,
            section: b.channel.section ? `${t("Section")} · ${b.channel.section}` : undefined,
            bots: `${t("Bots")} · ${b.channel.bots.map((bot) => bot.name).join(", ")}`,
          }
        : undefined,
    destination: b.status === "answered" && b.created?.kind === "channel" ? b.created : undefined,
    created: b.created?.label,
    routineId: b.created?.kind === "routine" ? b.created.id : undefined,
    routine: key ? r : undefined,
    status: key ? "" : result(b),
    actions: (b.actions ?? []).map((a) => ({ id: a.id, label: askActionLabel(a, t) })),
  };
}

type Input = {
  action: string;
  fields: Record<string, string>;
};
export function submit(id: string, group: boolean, key: string, raw: string, secret: string) {
  const { target, b } = JSON.parse(key) as { target: Target; b: AskCardBlock | Choice };
  const { action, fields } = JSON.parse(raw) as Input;
  if (b.kind === "choice" && !group) {
    if (action === CHOICE_DISMISSED_ANSWER_ID)
      return wire("onboarding/dismissFocus", { botId: id });
    if (b.options.some((o) => o.id === action))
      return wire("onboarding/choose", { botId: id, optionId: action });
  }
  if (!target || b.kind !== "ask") throw Error();
  let answer = action;
  let edits: ReturnType<typeof spawnBotEdits> | ReturnType<typeof draftChanges>;
  const form = askFormOf(b);
  if (isSecretAskBlock(b)) answer = secret;
  else if (form) answer = questions(id, key).wire();
  else {
    if (!isApprovalAskBlock(b) || !b.actions?.some((a) => a.id === action)) throw Error();
    if (action === "allow") {
      const result = edited(b, fields);
      if (result.reason) throw Error();
      edits = result.edits;
    }
  }
  if (!answer) throw Error();
  return wire("threads/answer", {
    ...(group ? { groupId: id } : { botId: id }),
    runId: target.runId,
    messageId: target.entryId,
    answer,
    edits,
  });
}

export function mailChanges(d: NonNullable<AskCardBlock["draft"]>, fields: Input["fields"]) {
  let recipients = d.recipients;
  for (const role of RECIPIENT_ROLES) {
    const room = d.fields?.[role];
    if (room === undefined || fields[role] === draftAddresses(d, role)) continue;
    const line = takeAddresses([], fields[role]!, room, true);
    if (line.typed.trim()) return undefined;
    recipients = withRole(recipients, role, line.addresses);
  }
  return draftChanges(d, {
    text: fields.text,
    subject: d.fields?.subject ? fields.subject : undefined,
    recipients,
  });
}

function edited(b: AskCardBlock, fields: Input["fields"]) {
  let edits: ReturnType<typeof spawnBotEdits> | ReturnType<typeof draftChanges>;
  if (b.spawnBot && fields.name !== undefined) {
    const next = { name: fields.name, instructions: fields.instructions! };
    if (!canEditSpawnBotCard(b.spawnBot, roster.viewer)) throw Error();
    const reason = validateSpawnBotArgs({ ...next }, []);
    if (reason) {
      if (!next.name.trim()) return { reason: t("Enter a bot name.") };
      if (next.name.trim().length > BOT_NAME_MAX_LENGTH)
        return {
          reason: t("Use at most {count} characters for the name.", { count: BOT_NAME_MAX_LENGTH }),
        };
      if (next.instructions.trim().length > SPAWN_BOT_INSTRUCTIONS_MAX_LENGTH)
        return {
          reason: t("Use at most {count} characters for instructions.", {
            count: SPAWN_BOT_INSTRUCTIONS_MAX_LENGTH,
          }),
        };
      return {
        reason: reason.startsWith("instructions")
          ? t("Remove invisible or control characters from the instructions.")
          : t("Use one line of visible text without brackets or web addresses for the name."),
      };
    }
    edits = spawnBotEdits(b.spawnBot, next);
  }
  const d = b.draft;
  if (d) {
    const changes = mailChanges(d, fields);
    if (!changes) return { reason: t("Not an email address") };
    const recipients = changes.recipients ?? d.recipients;
    if (!fields.text?.trim()) return { reason: t("Enter a message.") };
    if (fields.text.length > ASK_DRAFT_TEXT_MAX_LENGTH)
      return {
        reason: t("This message is longer than {count} characters.", {
          count: ASK_DRAFT_TEXT_MAX_LENGTH,
        }),
      };
    if (!recipients.some((r) => r.role === "to")) return { reason: t("Add a To address.") };
    const reason = draftFieldsError(d.fields, changes);
    if (reason) {
      if (/^This subject/.test(reason))
        return {
          reason: t("This subject is longer than {count} characters.", {
            count: ASK_DRAFT_SUBJECT_MAX_LENGTH,
          }),
        };
      if (/^A subject/.test(reason)) return { reason: t("A subject fits on one line.") };
      return { reason: t("Check the recipient addresses.") };
    }
    if (Object.keys(changes).length) edits = changes;
  }
  return { edits };
}

export function editError(key: string, fields: Input["fields"]) {
  return JSON.stringify(edited(JSON.parse(key).b, fields).reason ?? "");
}

export function receipt(key: string, body: string) {
  const { b, target } = JSON.parse(key);
  const { answer, edits } = JSON.parse(body).json;
  const card = withDraftEdits(b, edits);
  const result = present(
    { ...card, status: "answered", answer: isSecretAskBlock(card) ? "" : answer },
    target.entryId,
    null,
    false,
  );
  return JSON.stringify(result);
}
