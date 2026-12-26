import type { AskCardBlock, OptionId, QuestionId, SendResult } from "@tangow/core";
import { askFormOf, createAskCard } from "@tangow/core";
import { optionDetail } from "../../mobile/lib/ask-card.js";
import { t } from "./text.js";

type Timer = { id: number; delay: number; fire: () => void };
let sequence = 0;

// The shared presenter normally shows a bubble optimistically. Here the server's block
// draws the bubble. Until then keep the committing view, including its disabled controls.
function open(key: string, block: AskCardBlock) {
  let timer: Timer | undefined;
  let pending: { wire: string; resolve: (result: SendResult) => void } | undefined;
  const form = askFormOf(block);
  if (!form) throw Error();
  const card = createAskCard({
    key,
    form,
    waiting: true,
    present(change, apply) {
      if (change.kind !== "settle") apply();
    },
    send(wire) {
      return new Promise((resolve) => {
        pending = { wire, resolve };
      });
    },
    clock: {
      setTimeout(fire, delay) {
        timer = { id: ++sequence, delay, fire };
        return timer.id;
      },
      clearTimeout(handle) {
        if (timer?.id === handle) timer = undefined;
      },
    },
  });
  return {
    interrupt() {
      card.interrupt();
    },
    busy() {
      const v = card.view();
      return v.kind === "open" && v.busy;
    },
    wire() {
      if (!pending) throw Error();
      return pending.wire;
    },
    finish(reason: string) {
      pending?.resolve(reason ? { ok: false, message: reason } : { ok: true });
      pending = undefined;
    },
    intent(name: string, value: string) {
      switch (name) {
        case "tap":
          card.tap(value as OptionId);
          break;
        case "typeOther":
          card.typeOther(value);
          break;
        case "openOther":
          card.openOther();
          break;
        case "confirm":
          card.confirm();
          break;
        case "skip":
          card.skip();
          break;
        case "reopen":
          card.reopen(value as QuestionId);
          break;
        case "interrupt":
          card.interrupt();
          break;
        case "fire":
          if (timer?.id === Number(value)) timer.fire();
          break;
        case "view":
          break;
        default:
          throw Error();
      }
      const view = card.view();
      if (view.kind !== "open") throw Error();
      const step = view.step;
      const q = step?.question;
      const mark =
        step?.left == null
          ? ""
          : step.left > 0
            ? t("{count} more", { count: step.left })
            : step.reopened
              ? ""
              : t("Last one");
      return JSON.stringify({
        lines: view.lines.map((l) => ({
          id: l.questionId,
          label: l.label,
          value: l.value.kind === "skipped" ? t("Skipped") : l.value.text,
        })),
        heading: step?.left == null ? "" : (q?.header ?? ""),
        progress: mark && q?.header ? ` · ${mark}` : mark,
        header: step?.left == null ? "" : [q?.header, mark].filter(Boolean).join(" · "),
        id: q?.id,
        text: q?.text,
        options:
          q?.options.map((o) => ({
            ...o,
            detail: optionDetail(o, t),
          })) ?? [],
        selected: step?.selected ?? [],
        field: step?.field,
        skip: step?.skip ?? false,
        fieldAction: step?.left == null ? t("Send") : t("Next"),
        primary: view.primary === "next" ? t("Next") : view.primary ? t("Send") : undefined,
        busy: view.busy,
        error: view.error,
        timer: timer && { id: timer.id, delay: timer.delay },
        submit: !!pending,
      });
    },
  };
}
const live = new Map<string, ReturnType<typeof open>>();
export function questions(id: string, key: string) {
  const slot = JSON.stringify([id, key]);
  let held = live.get(slot);
  if (!held) {
    held = open(slot, JSON.parse(key).b);
    live.set(slot, held);
  }
  return held;
}
export function closeQuestions(id: string, keep?: Set<string>) {
  for (const [slot, card] of live) {
    const [chat, key] = JSON.parse(slot);
    if (chat !== id || keep?.has(key)) continue;
    card.interrupt();
    // Navigation can precede a refusal. Retain the resolver until the request
    // returns or a snapshot removes this target.
    if (!keep && card.busy()) continue;
    card.finish("");
    live.delete(slot);
  }
}
