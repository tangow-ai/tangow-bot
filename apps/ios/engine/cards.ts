import type { MessageBlock } from "@tangow/contracts";
import {
  ASK_ANSWER_MAX_LENGTH,
  ASK_DRAFT_TEXT_MAX_LENGTH,
  CHOICE_DISMISSED_ANSWER_ID,
} from "@tangow/contracts";
import type { AskCardBlock, AskResponse, QuestionId, ThreadView } from "@tangow/core";
import {
  ASK_SEND_HOLD_MS,
  ASK_STEP_HOLD_MS,
  askFormOf,
  askSettledOf,
  canEditSpawnBotCard,
  DRAFT_UNDO_MS,
  draftAddresses,
  draftCardView,
  draftChanges,
  draftFieldsError,
  draftSentTo,
  encodeAnswer,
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
  withRole,
} from "@tangow/core";
import { askActionLabel } from "../../mobile/lib/ask-action-label.js";
import { answerLines, optionDetail } from "../../mobile/lib/ask-card.js";
import { roster } from "./roster.js";
import { wire } from "./wire.js";

type Choice = Extract<MessageBlock, { kind: "choice" }>;
type Target = ReturnType<typeof waitingAnswerTarget>;
type Field = { id: string; label: string; value: string; editable: boolean };
const translate = (s: string, values?: Record<string, string | number>) =>
  s.replace("{description}", String(values?.description));
function result(b: AskCardBlock) {
  if (b.status !== "answered") return "No longer active";
  if (b.routine) {
    if (b.created)
      return `${b.confirms === "updated" ? "Routine updated" : "Routine created"} · ${b.created.label}`;
    switch (routineCardSettlement(b)) {
      case "failed":
        return "Couldn't create";
      case "not_now":
        return "Not now";
      case "creating":
        return "Creating…";
      default:
        return "Answered";
    }
  }
  const outcome = b.actions?.find((a) => a.id === b.answer)?.outcome;
  if (outcome) return outcome === "created" ? "Created" : "Cancelled";
  return b.answer === "allow"
    ? "Allowed once"
    : b.answer === "always"
      ? "Always allowed"
      : b.answer === "deny"
        ? "Denied"
        : "Answered";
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
    questions: [],
    title: "",
    detail: "",
    status: "",
    key: "",
  };
  if (b.kind === "choice") {
    const status = b.answerId
      ? `Answered: ${b.options.find((o) => o.id === b.answerId)?.label ?? b.answerId}`
      : group
        ? "No longer active"
        : "";
    return {
      ...base,
      title: b.question,
      detail: b.subtitle ?? "",
      status,
      key: status ? "" : JSON.stringify({ id, b }),
      actions: [...b.options, { id: CHOICE_DISMISSED_ANSWER_ID, label: "Dismiss" }],
    };
  }
  const key = target && b.status !== "answered" ? JSON.stringify({ target, b }) : "";
  const card = { ...base, key, title: b.text, detail: b.detail ?? "" };
  if (isSecretAskBlock(b))
    return {
      ...card,
      detail: b.credential?.origin ?? "",
      secret: b.purpose === "password" ? "Password" : b.purpose === "api_key" ? "API key" : "Code",
      status: key ? "" : b.status === "answered" ? "Saved" : "Waiting for this bot’s response.",
    };
  const form = askFormOf(b);
  if (form) {
    if (!key) {
      const settled = askSettledOf(form, b.status === "answered" ? storedAnswerOf(form, b) : null);
      return {
        ...base,
        line: settled.kind === "inactive" ? `${settled.line} · No longer active` : settled.line,
        bubble: answerLines(settled, translate).join("\n"),
      };
    }
    return {
      ...card,
      hold: form.questions.length > 1 ? ASK_STEP_HOLD_MS : ASK_SEND_HOLD_MS,
      questions: form.questions.map((q) => ({
        ...q,
        options: q.options.map((o) => ({ ...o, detail: optionDetail(o, translate) })),
      })),
    };
  }
  if (!isApprovalAskBlock(b) || b.channel) return null;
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
        ? `Sent to ${draftSentTo(d)}`
        : state.kind === "discarded"
          ? "Discarded"
          : state.kind === "replaced"
            ? "Replaced"
            : state.kind === "open" && state.sending
              ? "Sending…"
              : active
                ? ""
                : "No longer active";
    for (const role of RECIPIENT_ROLES) {
      const value = draftAddresses(d, role);
      if (value || d.fields?.[role] !== undefined)
        field(
          role,
          { to: "To", cc: "Cc", bcc: "Bcc" }[role],
          value,
          d.fields?.[role] !== undefined,
        );
    }
    if (d.subject || d.fields?.subject)
      field("subject", "Subject", d.subject ?? "", !!d.fields?.subject);
    field("text", "Message", d.body, true);
    return {
      ...card,
      key: active || "",
      title: [d.app.name, d.app.account].filter(Boolean).join(" · "),
      detail: d.failure?.reason ?? "",
      status,
      undo: DRAFT_UNDO_MS,
      actions: [
        ...(!d.failure?.disconnected
          ? [{ id: "allow", label: d.failure ? "Try again" : "Send" }]
          : []),
        { id: "deny", label: "Discard" },
      ],
    };
  }
  const r = b.routine;
  if (r && !key) card.detail = "";
  if (r && key)
    card.detail = [r.name, r.schedule, r.prompt, r.notify ? "Notifies you each run" : ""]
      .filter(Boolean)
      .join("\n");
  const bot = b.spawnBot;
  if (key && bot && canEditSpawnBotCard(bot, roster.viewer)) {
    card.title = "Create bot";
    field("name", "Name", bot.name, true);
    field("instructions", "Instructions", bot.instructions, true);
    card.detail = spawnBotReadOnlyDetail(bot) ?? "";
  }
  return {
    ...card,
    status: key ? "" : result(b),
    actions: (b.actions ?? []).map((a) => ({ id: a.id, label: askActionLabel(a, translate) })),
  };
}

type Input = {
  action: string;
  fields: Record<string, string>;
  answers: { ids: string[]; text: string }[];
};
export function submit(id: string, group: boolean, key: string, raw: string, secret: string) {
  const { target, b } = JSON.parse(key) as { target: Target; b: AskCardBlock | Choice };
  const { action, fields, answers } = JSON.parse(raw) as Input;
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
  else if (form) {
    const responses = new Map<QuestionId, AskResponse>();
    form.questions.forEach((q, i) => {
      const a = answers[i]!;
      const ids = q.options.filter((o) => a.ids.includes(o.id)).map((o) => o.id);
      if (a.text.length > ASK_ANSWER_MAX_LENGTH) throw Error();
      const text = a.text.trim();
      if (!q.multiSelect && ids.length + Number(!!text) > 1) throw Error();
      if (ids[0])
        responses.set(q.id, {
          kind: "options",
          ids: [ids[0], ...ids.slice(1)],
          other: text || null,
        });
      else if (text) responses.set(q.id, { kind: "text", text });
      else if (q.required) throw Error();
    });
    answer = encodeAnswer(form, responses).wire;
  } else {
    if (!isApprovalAskBlock(b) || !b.actions?.some((a) => a.id === action)) throw Error();
    if (action === "allow" && b.spawnBot && fields.name !== undefined) {
      const next = { name: fields.name, instructions: fields.instructions! };
      if (!canEditSpawnBotCard(b.spawnBot, roster.viewer) || validateSpawnBotArgs({ ...next }, []))
        throw Error();
      edits = spawnBotEdits(b.spawnBot, next);
    }
    const d = b.draft;
    if (action === "allow" && d) {
      let recipients = d.recipients;
      for (const role of RECIPIENT_ROLES) {
        const room = d.fields?.[role];
        if (room === undefined || fields[role] === draftAddresses(d, role)) continue;
        const line = takeAddresses([], fields[role]!, room, true);
        if (line.typed.trim()) throw Error();
        recipients = withRole(recipients, role, line.addresses);
      }
      const changes = draftChanges(d, {
        text: fields.text,
        subject: d.fields?.subject ? fields.subject : undefined,
        recipients,
      });
      if (
        !fields.text?.trim() ||
        fields.text.length > ASK_DRAFT_TEXT_MAX_LENGTH ||
        !recipients.some((r) => r.role === "to") ||
        draftFieldsError(d.fields, changes)
      )
        throw Error();
      if (Object.keys(changes).length) edits = changes;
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
